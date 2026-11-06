import { describe, expect, it } from "bun:test";
import {
	absolutePath,
	editorPathsText,
	PATH_DRAG_MIME,
	type PathDragItem,
	parsePathDrag,
	quotePathsForTerminal,
} from "./dragPaths";

const item = (over: Partial<PathDragItem> = {}): PathDragItem => ({
	workspaceId: "w1",
	path: "src/a b.ts",
	absPath: "/repo/src/a b.ts",
	isDir: false,
	...over,
});

describe("quotePathsForTerminal", () => {
	it("single-quotes a POSIX path and adds one trailing space", () => {
		expect(quotePathsForTerminal(["/repo/a b.ts"], "darwin")).toBe("'/repo/a b.ts' ");
		expect(quotePathsForTerminal(["/repo/x"], "linux")).toBe("'/repo/x' ");
	});

	it("escapes an embedded single quote for POSIX", () => {
		expect(quotePathsForTerminal(["/repo/it's"], "linux")).toBe("'/repo/it'\\''s' ");
	});

	it("keeps shell metacharacters inert and space-separates several paths", () => {
		expect(quotePathsForTerminal(["/r/$HOME", "/r/`x`;&"], "linux")).toBe("'/r/$HOME' '/r/`x`;&' ");
	});

	it("doubles single quotes for PowerShell on a Windows host", () => {
		expect(quotePathsForTerminal(["C:\\repo\\it's.ts"], "win32")).toBe("'C:\\repo\\it''s.ts' ");
	});

	it("treats an unknown host platform as POSIX and inserts nothing for no paths", () => {
		expect(quotePathsForTerminal(["/a"], null)).toBe("'/a' ");
		expect(quotePathsForTerminal([], "linux")).toBe("");
	});
});

describe("editorPathsText", () => {
	it("uses the workspace-relative path inside the same workspace", () => {
		expect(editorPathsText([item()], "w1")).toBe("src/a b.ts");
	});

	it("uses the absolute path for another workspace's item", () => {
		expect(editorPathsText([item({ workspaceId: "w2" })], "w1")).toBe("/repo/src/a b.ts");
	});

	it("puts each path on its own line", () => {
		expect(editorPathsText([item(), item({ path: "b.ts" })], "w1")).toBe("src/a b.ts\nb.ts");
	});
});

describe("parsePathDrag", () => {
	it("round-trips a payload list and tolerates a single object", () => {
		expect(parsePathDrag(JSON.stringify([item()]))).toEqual([item()]);
		expect(parsePathDrag(JSON.stringify(item()))).toEqual([item()]);
	});

	it("rejects malformed or foreign data", () => {
		expect(parsePathDrag("")).toEqual([]);
		expect(parsePathDrag("not json")).toEqual([]);
		expect(parsePathDrag(JSON.stringify({ path: 1 }))).toEqual([]);
		expect(parsePathDrag(JSON.stringify([item(), { nope: true }]))).toEqual([]);
	});

	it("exposes the MIME the tree writes", () => {
		expect(PATH_DRAG_MIME).toBe("application/x-thinkrail-path");
	});
});

describe("absolutePath", () => {
	it("joins with the host's separator", () => {
		expect(absolutePath("/repo/", "src/a.ts", "linux")).toBe("/repo/src/a.ts");
		expect(absolutePath("C:\\repo", "src/a.ts", "win32")).toBe("C:\\repo\\src\\a.ts");
	});
});
