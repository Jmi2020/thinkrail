import { describe, expect, it } from "bun:test";
import {
	absolutePath,
	editorPathsText,
	hasPathDrag,
	isSafeDropPath,
	PATH_DRAG_MIME,
	type PathDragContext,
	parsePathDrag,
	readPathDrag,
	terminalPathsText,
	writePathDrag,
} from "./dragPaths";

const ESC = String.fromCharCode(27);

function fakeTransfer(data: Record<string, string> = {}): DataTransfer {
	return {
		setData: (type: string, value: string) => {
			data[type] = value;
		},
		getData: (type: string) => data[type] ?? "",
		get types() {
			return Object.keys(data);
		},
		effectAllowed: "none",
	} as unknown as DataTransfer;
}

const context: PathDragContext = {
	rootOf: (id) => (id === "w1" ? "/repo/" : id === "w2" ? "/other" : undefined),
	platform: "linux",
};

function startDrag(path = "src/a b.ts", workspaceId = "w1") {
	Reflect.set(globalThis, "document", { addEventListener: () => {} });
	const transfer = fakeTransfer();
	writePathDrag(transfer, [{ workspaceId, path, isDir: false }]);
	return transfer;
}

describe("isSafeDropPath", () => {
	it("accepts ordinary paths including spaces and quotes", () => {
		expect(isSafeDropPath("/repo/it's a b.ts", "linux")).toBe(true);
	});

	it("rejects bracketed-paste terminators, newlines, tabs, NUL, DEL and C1 controls", () => {
		for (const bad of [
			`/r/${ESC}[201~rm`,
			"/r/a\nb",
			"/r/a\rb",
			"/r/a\tb",
			"/r/a\0b",
			"/r/a\u007fb",
			"/r/a\u009bb",
			"",
		]) {
			expect(isSafeDropPath(bad, "linux")).toBe(false);
		}
	});

	it("rejects PowerShell smart quotes only on a Windows host", () => {
		expect(isSafeDropPath("C:\\r\\a\u2018b", "win32")).toBe(false);
		expect(isSafeDropPath("C:\\r\\a\u201bb", "win32")).toBe(false);
		expect(isSafeDropPath("/r/a\u2018b", "linux")).toBe(true);
	});
});

describe("terminalPathsText", () => {
	it("single-quotes POSIX paths with one trailing space", () => {
		expect(terminalPathsText(["/repo/a b.ts"], "darwin")).toEqual({
			text: "'/repo/a b.ts' ",
			refused: 0,
		});
	});

	it("escapes an embedded single quote and keeps metacharacters inert", () => {
		expect(terminalPathsText(["/r/it's", "/r/$HOME;`x`"], "linux").text).toBe(
			"'/r/it'\\''s' '/r/$HOME;`x`' ",
		);
	});

	it("doubles single quotes for PowerShell on a Windows host", () => {
		expect(terminalPathsText(["C:\\repo\\it's.ts"], "win32").text).toBe("'C:\\repo\\it''s.ts' ");
	});

	it("skips and counts unsafe paths", () => {
		expect(terminalPathsText(["/ok", `/r/${ESC}[201~`, "/r/a\nb"], "linux")).toEqual({
			text: "'/ok' ",
			refused: 2,
		});
		expect(terminalPathsText(["/r/a\nb"], null)).toEqual({ text: "", refused: 1 });
	});
});

describe("editorPathsText", () => {
	it("is workspace-relative inside the root and absolute outside it", () => {
		expect(editorPathsText(["/repo/src/a b.ts", "/elsewhere/x.ts"], "/repo", "linux").text).toBe(
			"src/a b.ts\n/elsewhere/x.ts",
		);
	});

	it("does not treat a sibling directory sharing the root prefix as inside", () => {
		expect(editorPathsText(["/repo-two/x.ts"], "/repo", "linux").text).toBe("/repo-two/x.ts");
	});

	it("matches a Windows root case-insensitively and writes forward slashes", () => {
		expect(editorPathsText(["c:\\Repo\\src\\a.ts"], "C:\\repo", "win32").text).toBe("src/a.ts");
	});

	it("skips and counts unsafe paths", () => {
		expect(editorPathsText(["/repo/a\nb", "/repo/ok"], "/repo", "linux")).toEqual({
			text: "ok",
			refused: 1,
		});
	});
});

describe("tree drag payload", () => {
	it("round-trips and rebuilds absPath from the trusted root", () => {
		const transfer = startDrag();
		expect(hasPathDrag(transfer.types)).toBe(true);
		expect(readPathDrag(transfer, context)).toEqual([
			{ workspaceId: "w1", path: "src/a b.ts", isDir: false, absPath: "/repo/src/a b.ts" },
		]);
	});

	it("ignores a forged absPath in the payload", () => {
		const transfer = startDrag();
		const real = JSON.parse(transfer.getData(PATH_DRAG_MIME));
		real.items[0].absPath = "/etc/passwd";
		transfer.setData(PATH_DRAG_MIME, JSON.stringify(real));
		expect(readPathDrag(transfer, context)[0]?.absPath).toBe("/repo/src/a b.ts");
	});

	it("ignores a payload whose nonce does not match this document's drag", () => {
		startDrag();
		const forged = fakeTransfer({
			[PATH_DRAG_MIME]: JSON.stringify({
				nonce: "guess",
				items: [{ workspaceId: "w1", path: "a", isDir: false }],
			}),
		});
		expect(readPathDrag(forged, context)).toEqual([]);
	});

	it("ignores a foreign payload when no drag started here", () => {
		expect(
			parsePathDrag(
				JSON.stringify({ nonce: "x", items: [{ workspaceId: "w1", path: "a", isDir: false }] }),
				null,
			),
		).toEqual([]);
	});

	it("rejects traversal, absolute and unknown-workspace paths", () => {
		for (const [path, workspaceId] of [
			["../x", "w1"],
			["a/../../x", "w1"],
			["/etc/passwd", "w1"],
			["C:\\x", "w1"],
			["a", "nope"],
		] as const) {
			expect(readPathDrag(startDrag(path, workspaceId), context)).toEqual([]);
		}
	});

	it("rejects malformed data", () => {
		startDrag();
		for (const raw of ["", "not json", "[]", JSON.stringify({ nonce: 1 })]) {
			expect(readPathDrag(fakeTransfer({ [PATH_DRAG_MIME]: raw }), context)).toEqual([]);
		}
	});
});

describe("absolutePath", () => {
	it("joins with the host's separator", () => {
		expect(absolutePath("/repo/", "src/a.ts", "linux")).toBe("/repo/src/a.ts");
		expect(absolutePath("C:\\repo", "src/a.ts", "win32")).toBe("C:\\repo\\src\\a.ts");
	});
});
