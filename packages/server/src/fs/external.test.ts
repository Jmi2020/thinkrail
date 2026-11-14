import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashBytes } from "./content";
import { isExternalFile, MAX_EXTERNAL_FILE_BYTES, readExternalFile } from "./external";

let dir: string;
const posixTest = process.platform === "win32" ? test.skip : test;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "trpi-fs-external-"));
	mkdirSync(join(dir, "repo", ".git"), { recursive: true });
	writeFileSync(join(dir, "repo", ".git", "config"), "[core]\n");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("a text file is read with the same meta readFile reports", () => {
	const text = "# Soul\n\nline 2\n";
	writeFileSync(join(dir, "SOUL.md"), text);
	expect(isExternalFile(join(dir, "SOUL.md"))).toBe(true);
	expect(readExternalFile(join(dir, "SOUL.md"))).toEqual({
		content: text,
		meta: {
			hash: hashBytes(Buffer.from(text)),
			byteLength: Buffer.byteLength(text),
			text: true,
			mime: "text/markdown",
		},
	});
});

test("a byte-only file is classified, and its bytes are not sent", () => {
	const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
	writeFileSync(join(dir, "logo.txt"), png);
	expect(readExternalFile(join(dir, "logo.txt"))).toEqual({
		content: "",
		meta: { hash: hashBytes(png), byteLength: png.byteLength, text: false, mime: "image/png" },
	});
});

test("only an absolute path is accepted", () => {
	writeFileSync(join(dir, "notes.txt"), "notes\n");
	for (const path of ["notes.txt", "~/notes.txt", 42 as unknown as string]) {
		expect(isExternalFile(path)).toBe(false);
		expect(() => readExternalFile(path)).toThrow("absolute path");
	}
});

test("nothing under .git is read, however it is spelled", () => {
	const config = join(dir, "repo", ".git", "config");
	expect(isExternalFile(config)).toBe(false);
	expect(() => readExternalFile(config)).toThrow(".git");
	expect(() => readExternalFile(join(dir, "repo", ".GIT", "config"))).toThrow(".git");
	expect(() => readExternalFile(join(dir, "repo", "x", "..", ".git", "config"))).toThrow(".git");
});

posixTest("a symlink is judged by what it points at", () => {
	writeFileSync(join(dir, "real.md"), "real\n");
	symlinkSync(join(dir, "real.md"), join(dir, "link.md"));
	symlinkSync(join(dir, "repo", ".git", "config"), join(dir, "gitconfig"));
	expect(readExternalFile(join(dir, "link.md")).content).toBe("real\n");
	expect(isExternalFile(join(dir, "gitconfig"))).toBe(false);
	expect(() => readExternalFile(join(dir, "gitconfig"))).toThrow(".git");
});

test("folders, missing files and oversized files are refused", () => {
	writeFileSync(join(dir, "huge.log"), "");
	truncateSync(join(dir, "huge.log"), MAX_EXTERNAL_FILE_BYTES + 1);
	for (const path of [dir, join(dir, "nope.txt"), join(dir, "huge.log")]) {
		expect(isExternalFile(path)).toBe(false);
	}
	expect(() => readExternalFile(dir)).toThrow("Not a regular file");
	expect(() => readExternalFile(join(dir, "nope.txt"))).toThrow();
	expect(() => readExternalFile(join(dir, "huge.log"))).toThrow("too large");
});

posixTest("a named pipe is refused without waiting for a writer", () => {
	execFileSync("mkfifo", [join(dir, "pipe")]);
	expect(isExternalFile(join(dir, "pipe"))).toBe(false);
	expect(() => readExternalFile(join(dir, "pipe"))).toThrow("Not a regular file");
});
