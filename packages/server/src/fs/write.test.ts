import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashBytes } from "./content";
import { writeFile } from "./write";

let dataDir: string;
let root: string;
const savedDataDir = process.env.THINKRAIL_DATA_DIR;
const UTF8 = new TextEncoder();

function hashOf(text: string): string {
	return hashBytes(UTF8.encode(text));
}

beforeEach(() => {
	dataDir = mkdtempSync(join(tmpdir(), "trpi-fs-write-test-"));
	process.env.THINKRAIL_DATA_DIR = dataDir;
	root = join(dataDir, "worktree");
	mkdirSync(join(root, "src"), { recursive: true });
	mkdirSync(join(root, ".git"));
	writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([{ id: "w1", projectId: "p1", name: "w1", worktreePath: root, createdAt: 1 }]),
	);
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	if (savedDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
	else process.env.THINKRAIL_DATA_DIR = savedDataDir;
});

test("writeFile replaces the file it was handed the hash of and answers the written bytes' meta", () => {
	const result = writeFile({
		workspaceId: "w1",
		path: "src/a.ts",
		content: "export const a = 2;\n",
		expectHash: hashOf("export const a = 1;\n"),
	});

	expect(result).toEqual({
		ok: true,
		meta: { hash: hashOf("export const a = 2;\n"), byteLength: 20, text: true },
	});
	expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toBe("export const a = 2;\n");
	expect(readdirSync(join(root, "src"))).toEqual(["a.ts"]);
});

test("writeFile refuses a stale base and reports the hash on disk without writing", () => {
	writeFileSync(join(root, "src", "a.ts"), "export const a = 'agent';\n");

	expect(
		writeFile({
			workspaceId: "w1",
			path: "src/a.ts",
			content: "export const a = 2;\n",
			expectHash: hashOf("export const a = 1;\n"),
		}),
	).toEqual({ ok: false, reason: "stale", currentHash: hashOf("export const a = 'agent';\n") });
	expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toBe("export const a = 'agent';\n");
});

test("a deleted file is stale with a null hash and is recreated when the save expects it absent", () => {
	rmSync(join(root, "src"), { recursive: true });

	expect(
		writeFile({
			workspaceId: "w1",
			path: "src/a.ts",
			content: "restored\n",
			expectHash: hashOf("export const a = 1;\n"),
		}),
	).toEqual({ ok: false, reason: "stale", currentHash: null });
	expect(existsSync(join(root, "src", "a.ts"))).toBe(false);

	const result = writeFile({
		workspaceId: "w1",
		path: "src/a.ts",
		content: "restored\n",
		expectHash: null,
	});
	expect(result.ok).toBe(true);
	expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toBe("restored\n");
});

test("writeFile refuses paths outside the worktree and inside .git", () => {
	const save = (path: string) => () =>
		writeFile({ workspaceId: "w1", path, content: "x", expectHash: null });

	expect(save("../escaped.txt")).toThrow("escapes");
	expect(save(".git/config")).toThrow(".git");
	expect(existsSync(join(dataDir, "escaped.txt"))).toBe(false);
	expect(existsSync(join(root, ".git", "config"))).toBe(false);
});

test("writeFile refuses a target whose bytes are not text", () => {
	const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
	writeFileSync(join(root, "logo.png"), png);

	expect(() =>
		writeFile({ workspaceId: "w1", path: "logo.png", content: "x", expectHash: hashBytes(png) }),
	).toThrow("not a text file");
	expect(readFileSync(join(root, "logo.png"))).toEqual(Buffer.from(png));
});

const posixTest = process.platform === "win32" ? test.skip : test;

posixTest("writeFile keeps the file's permission bits", () => {
	const path = join(root, "run.sh");
	writeFileSync(path, "#!/bin/sh\n");
	chmodSync(path, 0o755);

	writeFile({
		workspaceId: "w1",
		path: "run.sh",
		content: "#!/bin/sh\necho hi\n",
		expectHash: hashOf("#!/bin/sh\n"),
	});

	expect(statSync(path).mode & 0o777).toBe(0o755);
});

posixTest("writeFile refuses a symlinked leaf instead of replacing or following it", () => {
	const target = join(root, "src", "a.ts");
	symlinkSync(target, join(root, "link.ts"));

	expect(() =>
		writeFile({
			workspaceId: "w1",
			path: "link.ts",
			content: "x",
			expectHash: hashOf("export const a = 1;\n"),
		}),
	).toThrow("not a regular file");
	expect(readFileSync(target, "utf8")).toBe("export const a = 1;\n");
});

test("writeFile keeps a leading UTF-8 BOM the editor's text did not carry", () => {
	const path = join(root, "bom.txt");
	const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("old\n")]);
	writeFileSync(path, original);

	const result = writeFile({
		workspaceId: "w1",
		path: "bom.txt",
		content: "new\n",
		expectHash: hashBytes(original),
	});

	const written = readFileSync(path);
	expect([...written.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	expect(written.subarray(3).toString("utf8")).toBe("new\n");
	expect(result).toMatchObject({ ok: true, meta: { hash: hashBytes(written) } });

	writeFile({
		workspaceId: "w1",
		path: "bom.txt",
		content: "\uFEFFnewer\n",
		expectHash: hashBytes(written),
	});
	expect(readFileSync(path).toString("utf8")).toBe("\uFEFFnewer\n");
});
