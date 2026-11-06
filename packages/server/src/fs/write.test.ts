import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashBytes } from "./content";
import { readFile, resolveWorktreeWriteTarget } from "./files";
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

posixTest(
	"writeFile writes through an in-worktree symlink to its target and keeps the link",
	() => {
		const target = join(root, "src", "a.ts");
		chmodSync(target, 0o755);
		symlinkSync(join("src", "a.ts"), join(root, "link.ts"));

		const result = writeFile({
			workspaceId: "w1",
			path: "link.ts",
			content: "export const a = 2;\n",
			expectHash: hashOf("export const a = 1;\n"),
		});

		expect(result).toMatchObject({ ok: true, meta: { hash: hashOf("export const a = 2;\n") } });
		expect(readFileSync(target, "utf8")).toBe("export const a = 2;\n");
		expect(lstatSync(join(root, "link.ts")).isSymbolicLink()).toBe(true);
		expect(readlinkSync(join(root, "link.ts"))).toBe(join("src", "a.ts"));
		expect(statSync(target).mode & 0o777).toBe(0o755);
		expect(
			writeFile({
				workspaceId: "w1",
				path: "link.ts",
				content: "x",
				expectHash: hashOf("export const a = 1;\n"),
			}),
		).toEqual({ ok: false, reason: "stale", currentHash: hashOf("export const a = 2;\n") });
	},
);

posixTest("writeFile refuses a symlink that escapes the worktree, reaches .git, or dangles", () => {
	const outside = join(dataDir, "outside.txt");
	writeFileSync(outside, "outside\n");
	symlinkSync(outside, join(root, "escape.ts"));
	writeFileSync(join(root, ".git", "config"), "[core]\n");
	symlinkSync(join(".git", "config"), join(root, "git-link"));
	symlinkSync(join(root, "missing.ts"), join(root, "dangling.ts"));
	const save = (path: string, expectHash: string | null) => () =>
		writeFile({ workspaceId: "w1", path, content: "x", expectHash });

	expect(save("escape.ts", hashOf("outside\n"))).toThrow("escapes");
	expect(save("git-link", hashOf("[core]\n"))).toThrow(".git");
	expect(save("dangling.ts", null)).toThrow("dangling");
	expect(readFileSync(outside, "utf8")).toBe("outside\n");
	expect(readFileSync(join(root, ".git", "config"), "utf8")).toBe("[core]\n");
	expect(existsSync(join(root, "missing.ts"))).toBe(false);
});

posixTest("the write target is the real path the resolver validated, re-resolved per save", () => {
	const outside = join(dataDir, "outside.txt");
	writeFileSync(outside, "export const a = 1;\n");
	symlinkSync(join("src", "a.ts"), join(root, "link.ts"));
	expect(resolveWorktreeWriteTarget("w1", "link.ts")).toBe(realpathSync(join(root, "src", "a.ts")));
	expect(resolveWorktreeWriteTarget("w1", "src/a.ts")).toBe(join(root, "src", "a.ts"));

	const { meta } = readFile("w1", "link.ts");
	rmSync(join(root, "link.ts"));
	symlinkSync(outside, join(root, "link.ts"));

	expect(() =>
		writeFile({ workspaceId: "w1", path: "link.ts", content: "x", expectHash: meta.hash }),
	).toThrow("escapes");
	expect(readFileSync(outside, "utf8")).toBe("export const a = 1;\n");
	expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toBe("export const a = 1;\n");
});

posixTest("writeFile refuses a symlink to a directory or a FIFO without reading it", () => {
	symlinkSync("src", join(root, "dir-link"));
	expect(() =>
		writeFile({ workspaceId: "w1", path: "dir-link", content: "x", expectHash: null }),
	).toThrow("not a regular file");

	const fifo = join(root, "pipe");
	if (spawnSync("mkfifo", [fifo]).status !== 0) return;
	symlinkSync("pipe", join(root, "pipe-link"));
	expect(() =>
		writeFile({ workspaceId: "w1", path: "pipe-link", content: "x", expectHash: null }),
	).toThrow("not a regular file");
	expect(lstatSync(fifo).isFIFO()).toBe(true);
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
