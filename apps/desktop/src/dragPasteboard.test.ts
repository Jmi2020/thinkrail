import { describe, expect, test } from "bun:test";
import {
	type CommandResult,
	type CommandRunner,
	createDroppedPathsReader,
	DRAG_PASTEBOARD_SCRIPT,
	DragPasteboardError,
	type DragPasteboardRun,
	type DragPasteboardSnapshot,
	parseDragPasteboardOutput,
	readDragPasteboard,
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

function output(changeCount: number, paths: string[]): string {
	return `${JSON.stringify({ changeCount, paths })}\n`;
}

describe("readDragPasteboard", () => {
	test("runs one fixed argv-only osascript with the 3 s / 1 MiB bounds", async () => {
		const { run, calls } = runner({ exitCode: 0, stdout: output(7, ["/Users/me/a b.txt"]) });
		await expect(readDragPasteboard(run)).resolves.toEqual({
			changeCount: 7,
			paths: ["/Users/me/a b.txt"],
		});
		expect(calls).toEqual([
			{
				command: ["/usr/bin/osascript", "-l", "JavaScript", "-e", DRAG_PASTEBOARD_SCRIPT],
				limits: { timeoutMs: 3000, maxBytes: 1024 * 1024 },
			},
		]);
	});

	test("reads the drag pasteboard's generation and file URLs only", () => {
		expect(DRAG_PASTEBOARD_SCRIPT).toContain(
			"$.NSPasteboard.pasteboardWithName($.NSPasteboardNameDrag)",
		);
		expect(DRAG_PASTEBOARD_SCRIPT).toContain("Number(board.changeCount)");
		expect(DRAG_PASTEBOARD_SCRIPT).toContain("NSPasteboardURLReadingFileURLsOnlyKey: true");
		expect(DRAG_PASTEBOARD_SCRIPT).not.toContain("generalPasteboard");
	});

	test("classifies a killed, failed, unlaunchable or oversized run", async () => {
		const read = (result: CommandResult | Error) => failure(readDragPasteboard(runner(result).run));
		expect(await read({ exitCode: null, stdout: "" })).toBe("DRAG_PASTEBOARD_TIMEOUT");
		expect(await read({ exitCode: 1, stdout: output(1, []) })).toBe(
			"DRAG_PASTEBOARD_COMMAND_FAILED",
		);
		expect(await read(new Error("ENOENT"))).toBe("DRAG_PASTEBOARD_COMMAND_FAILED");
		expect(await read({ exitCode: null, stdout: "x".repeat(1024 * 1024 + 1) })).toBe(
			"DRAG_PASTEBOARD_OUTPUT_LIMIT",
		);
		expect(await read({ exitCode: 0, stdout: output(1, [`/${"é".repeat(600 * 1024)}`]) })).toBe(
			"DRAG_PASTEBOARD_OUTPUT_LIMIT",
		);
	});
});

describe("parseDragPasteboardOutput", () => {
	test("keeps absolute paths verbatim, including quotes and decomposed Unicode", () => {
		expect(
			parseDragPasteboardOutput(
				`{"changeCount":0,"paths":["/tmp/it's a dir","/tmp/nai\\u0308ve.txt"]}`,
			),
		).toEqual({ changeCount: 0, paths: ["/tmp/it's a dir", "/tmp/naïve.txt"] });
		expect(parseDragPasteboardOutput(output(3, []))).toEqual({ changeCount: 3, paths: [] });
	});

	test("fails the whole read on a malformed answer", () => {
		for (const stdout of [
			"",
			"not json",
			"null",
			'["/tmp/a"]',
			'{"paths":["/tmp/a"]}',
			'{"changeCount":"4","paths":[]}',
			'{"changeCount":-1,"paths":[]}',
			'{"changeCount":1.5,"paths":[]}',
			'{"changeCount":1,"paths":"/tmp/a"}',
			output(1, ["/tmp/a", 3 as unknown as string]),
			output(1, ["relative/a"]),
			output(1, [""]),
			output(1, ["/tmp/a\nb"]),
			output(1, ["/tmp/a\u001b[201~"]),
			output(1, ["/tmp/a\u0085"]),
		]) {
			expect(() => parseDragPasteboardOutput(stdout)).toThrow(
				expect.objectContaining({ code: "DRAG_PASTEBOARD_INVALID_RESPONSE" }),
			);
		}
	});

	test("refuses more than 256 entries", () => {
		const paths = Array.from({ length: 256 }, (_, index) => `/tmp/${index}`);
		expect(parseDragPasteboardOutput(output(1, paths)).paths).toHaveLength(256);
		expect(() => parseDragPasteboardOutput(output(1, [...paths, "/tmp/x"]))).toThrow(
			expect.objectContaining({ code: "DRAG_PASTEBOARD_FILE_LIMIT" }),
		);
	});
});

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

function server(answers: (DragPasteboardSnapshot | Error)[]) {
	let clock = 10_000;
	const sleeps: number[] = [];
	const runs: DragPasteboardRun[] = [];
	let reads = 0;
	const read = createDroppedPathsReader({
		platform: "darwin",
		read: async () => {
			reads += 1;
			const answer = answers.shift() ?? { changeCount: 0, paths: [] };
			if (answer instanceof Error) throw answer;
			return answer;
		},
		now: () => clock,
		sleep: async (ms) => {
			sleeps.push(ms);
			clock += ms;
		},
		onRun: (run) => runs.push(run),
	});
	return {
		read,
		reads: () => reads,
		sleeps,
		runs,
		advance: (ms: number) => {
			clock += ms;
		},
	};
}

describe("createDroppedPathsReader", () => {
	test("serves each drag-pasteboard generation at most once", async () => {
		const reader = server([
			{ changeCount: 5, paths: ["/tmp/a"] },
			{ changeCount: 5, paths: ["/tmp/a"] },
			{ changeCount: 6, paths: ["/tmp/b"] },
		]);
		await expect(reader.read()).resolves.toEqual(["/tmp/a"]);
		reader.advance(1000);
		await expect(reader.read()).resolves.toEqual([]);
		reader.advance(1000);
		await expect(reader.read()).resolves.toEqual(["/tmp/b"]);
		expect(reader.reads()).toBe(3);
		expect(reader.runs).toEqual([
			{ changeCount: 5, paths: ["/tmp/a"] },
			{ changeCount: 5, paths: ["/tmp/a"] },
			{ changeCount: 6, paths: ["/tmp/b"] },
		]);
	});

	test("coalesces concurrent reads into one run, and only the first caller gets the paths", async () => {
		const pending = deferred<DragPasteboardSnapshot>();
		let reads = 0;
		const read = createDroppedPathsReader({
			platform: "darwin",
			read: () => {
				reads += 1;
				return pending.promise;
			},
			now: () => 0,
			sleep: async () => {},
		});
		const calls = [read(), read(), read()];
		pending.resolve({ changeCount: 9, paths: ["/tmp/a"] });
		expect(await Promise.all(calls)).toEqual([["/tmp/a"], [], []]);
		expect(reads).toBe(1);
	});

	test("spawns at most once per 500 ms, delaying a later read instead of dropping it", async () => {
		const reader = server([
			{ changeCount: 1, paths: ["/tmp/a"] },
			{ changeCount: 2, paths: ["/tmp/b"] },
			{ changeCount: 3, paths: ["/tmp/c"] },
		]);
		await expect(reader.read()).resolves.toEqual(["/tmp/a"]);
		reader.advance(120);
		await expect(reader.read()).resolves.toEqual(["/tmp/b"]);
		expect(reader.sleeps).toEqual([380]);
		reader.advance(500);
		await expect(reader.read()).resolves.toEqual(["/tmp/c"]);
		expect(reader.sleeps).toEqual([380]);
	});

	test("a failed run serves nothing, claims no generation and lets the next read retry", async () => {
		const reader = server([
			new DragPasteboardError("DRAG_PASTEBOARD_TIMEOUT"),
			{ changeCount: 4, paths: ["/tmp/a"] },
		]);
		await expect(reader.read()).resolves.toEqual([]);
		expect(reader.runs[0]).toEqual({ error: expect.any(DragPasteboardError) });
		reader.advance(1000);
		await expect(reader.read()).resolves.toEqual(["/tmp/a"]);
	});

	test("answers [] without reading off macOS", async () => {
		for (const platform of ["linux", "win32"] as const) {
			let reads = 0;
			const read = createDroppedPathsReader({
				platform,
				read: async () => {
					reads += 1;
					return { changeCount: 1, paths: ["/a"] };
				},
			});
			await expect(read()).resolves.toEqual([]);
			expect(reads).toBe(0);
		}
	});
});
