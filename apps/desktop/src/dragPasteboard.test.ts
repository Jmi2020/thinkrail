import { describe, expect, test } from "bun:test";
import {
	type CommandResult,
	type CommandRunner,
	DRAG_PASTEBOARD_SCRIPT,
	DragPasteboardError,
	parseDragPasteboardOutput,
	readDragPasteboardPaths,
} from "./dragPasteboard";

function runner(result: CommandResult | Error) {
	const calls: { command: readonly string[]; limits: { timeoutMs: number; maxBytes: number } }[] =
		[];
	const run: CommandRunner = async (command, limits) => {
		calls.push({ command, limits });
		if (result instanceof Error) throw result;
		return result;
	};
	return { run, calls };
}

async function failure(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof DragPasteboardError) return error.code;
		throw error;
	}
	throw new Error("expected the read to fail");
}

describe("readDragPasteboardPaths", () => {
	test("runs one fixed argv-only osascript with the 3 s / 1 MiB bounds", async () => {
		const { run, calls } = runner({ exitCode: 0, stdout: '["/Users/me/a b.txt","/tmp/x"]\n' });
		await expect(readDragPasteboardPaths({ platform: "darwin", run })).resolves.toEqual([
			"/Users/me/a b.txt",
			"/tmp/x",
		]);
		expect(calls).toEqual([
			{
				command: ["/usr/bin/osascript", "-l", "JavaScript", "-e", DRAG_PASTEBOARD_SCRIPT],
				limits: { timeoutMs: 3000, maxBytes: 1024 * 1024 },
			},
		]);
	});

	test("reads the drag pasteboard's file URLs only", () => {
		expect(DRAG_PASTEBOARD_SCRIPT).toContain(
			"$.NSPasteboard.pasteboardWithName($.NSPasteboardNameDrag)",
		);
		expect(DRAG_PASTEBOARD_SCRIPT).toContain("NSPasteboardURLReadingFileURLsOnlyKey: true");
		expect(DRAG_PASTEBOARD_SCRIPT).not.toContain("generalPasteboard");
	});

	test("answers [] without spawning off macOS", async () => {
		for (const platform of ["linux", "win32"] as const) {
			const { run, calls } = runner({ exitCode: 0, stdout: '["/a"]' });
			await expect(readDragPasteboardPaths({ platform, run })).resolves.toEqual([]);
			expect(calls).toHaveLength(0);
		}
	});

	test("an empty drag pasteboard is an empty answer, not a failure", async () => {
		const { run } = runner({ exitCode: 0, stdout: "[]\n" });
		await expect(readDragPasteboardPaths({ platform: "darwin", run })).resolves.toEqual([]);
	});

	test("classifies a killed, failed, unlaunchable or oversized run", async () => {
		const read = (result: CommandResult | Error) =>
			failure(readDragPasteboardPaths({ platform: "darwin", run: runner(result).run }));
		expect(await read({ exitCode: null, stdout: "" })).toBe("DRAG_PASTEBOARD_TIMEOUT");
		expect(await read({ exitCode: 1, stdout: "[]" })).toBe("DRAG_PASTEBOARD_COMMAND_FAILED");
		expect(await read(new Error("ENOENT"))).toBe("DRAG_PASTEBOARD_COMMAND_FAILED");
		expect(await read({ exitCode: null, stdout: "x".repeat(1024 * 1024 + 1) })).toBe(
			"DRAG_PASTEBOARD_OUTPUT_LIMIT",
		);
		expect(await read({ exitCode: 0, stdout: `["/${"é".repeat(600 * 1024)}"]` })).toBe(
			"DRAG_PASTEBOARD_OUTPUT_LIMIT",
		);
	});
});

describe("parseDragPasteboardOutput", () => {
	test("keeps absolute paths verbatim, including quotes and decomposed Unicode", () => {
		expect(parseDragPasteboardOutput(`["/tmp/it's a dir","/tmp/nai\\u0308ve.txt"]`)).toEqual([
			"/tmp/it's a dir",
			"/tmp/naïve.txt",
		]);
	});

	test("fails the whole read on a malformed answer", () => {
		for (const output of [
			"",
			"not json",
			'{"paths":[]}',
			'"/tmp/a"',
			'["/tmp/a", 3]',
			'["relative/a"]',
			'[""]',
			'["/tmp/a\\nb"]',
			'["/tmp/a\\u001b[201~"]',
			'["/tmp/a\\u0085"]',
		]) {
			expect(() => parseDragPasteboardOutput(output)).toThrow(
				expect.objectContaining({ code: "DRAG_PASTEBOARD_INVALID_RESPONSE" }),
			);
		}
	});

	test("refuses more than 256 entries", () => {
		const paths = Array.from({ length: 256 }, (_, index) => `/tmp/${index}`);
		expect(parseDragPasteboardOutput(JSON.stringify(paths))).toHaveLength(256);
		expect(() => parseDragPasteboardOutput(JSON.stringify([...paths, "/tmp/x"]))).toThrow(
			expect.objectContaining({ code: "DRAG_PASTEBOARD_FILE_LIMIT" }),
		);
	});
});
