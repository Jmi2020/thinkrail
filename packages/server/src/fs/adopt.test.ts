import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodedError } from "@thinkrail/shared/codedError";
import { adoptDroppedFiles, dropStagingDir, moveFile, numberedName } from "./adopt";

const SCREENSHOT = "Screenshot 2026-11-08 at 9.14.26\u202FAM.png";

let dataDir: string;
let root: string;
let drops: string;
const savedDataDir = process.env.THINKRAIL_DATA_DIR;

function stage(name: string, content = name): string {
	const folder = join(dropStagingDir(), crypto.randomUUID(), "0");
	mkdirSync(folder, { recursive: true });
	const path = join(folder, name);
	writeFileSync(path, content);
	return path;
}

function adopt(paths: string[]): string[] {
	return adoptDroppedFiles({ workspaceId: "w1", paths }).paths;
}

function codeOf(run: () => unknown): string | undefined {
	try {
		run();
	} catch (error) {
		return error instanceof CodedError ? error.code : "uncoded";
	}
	return undefined;
}

function git(...args: string[]): string {
	const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
	if (result.status !== 0) throw new Error(result.stderr);
	return result.stdout;
}

beforeEach(() => {
	dataDir = mkdtempSync(join(tmpdir(), "trpi-fs-adopt-test-"));
	process.env.THINKRAIL_DATA_DIR = dataDir;
	root = join(dataDir, "worktree");
	drops = join(root, ".thinkrail-drops");
	mkdirSync(root);
	mkdirSync(dropStagingDir(), { recursive: true });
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

test("a staged drop moves into the worktree's self-ignoring drops folder under its own name", () => {
	git("init", "--quiet");
	writeFileSync(join(root, ".gitignore"), "node_modules\n");
	const staged = stage(SCREENSHOT, "png bytes");

	expect(adopt([staged])).toEqual([join(drops, SCREENSHOT)]);

	expect(readFileSync(join(drops, SCREENSHOT), "utf8")).toBe("png bytes");
	expect(existsSync(staged)).toBe(false);
	expect(readFileSync(join(drops, ".gitignore"), "utf8")).toBe("*\n");
	expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe("node_modules\n");
	expect(git("status", "--porcelain", "--untracked-files=all")).toBe("?? .gitignore\n");
	expect(readdirSync(dropStagingDir())).toEqual([]);
});

test("a name already taken gets the next free number, and nothing is overwritten", () => {
	mkdirSync(drops);
	writeFileSync(join(drops, "shot.png"), "first");
	writeFileSync(join(drops, ".gitignore"), "custom\n");

	expect(adopt([stage("shot.png", "second"), stage("shot.png", "third")])).toEqual([
		join(drops, "shot 2.png"),
		join(drops, "shot 3.png"),
	]);
	expect(readFileSync(join(drops, "shot.png"), "utf8")).toBe("first");
	expect(readFileSync(join(drops, "shot 2.png"), "utf8")).toBe("second");
	expect(readFileSync(join(drops, "shot 3.png"), "utf8")).toBe("third");
	expect(readFileSync(join(drops, ".gitignore"), "utf8")).toBe("custom\n");
	expect(adopt([stage(".gitignore")])).toEqual([join(drops, ".gitignore 2")]);
});

test("numbered names keep the extension and the rest of the name intact", () => {
	expect(numberedName(SCREENSHOT, 2)).toBe("Screenshot 2026-11-08 at 9.14.26\u202FAM 2.png");
	expect(numberedName("archive.tar.gz", 3)).toBe("archive.tar 3.gz");
	expect(numberedName("README", 2)).toBe("README 2");
	expect(numberedName("a.png", 1)).toBe("a.png");
});

test("only regular files inside the staging folder are adopted, and a refusal moves nothing", () => {
	const staged = stage("ok.png");
	writeFileSync(join(root, "inside.txt"), "x");
	const outside = join(dataDir, "outside.txt");
	writeFileSync(outside, "x");
	const link = join(dropStagingDir(), "link.txt");
	symlinkSync(outside, link);
	const folder = join(dropStagingDir(), "folder");
	mkdirSync(folder);

	for (const path of [
		join(root, "inside.txt"),
		outside,
		link,
		folder,
		dropStagingDir(),
		"relative.png",
		join(dropStagingDir(), "missing.png"),
		join(dropStagingDir(), "..", "outside.txt"),
	]) {
		expect(codeOf(() => adopt([staged, path]))).toBe("DROP_SOURCE_REFUSED");
	}
	expect(codeOf(() => adopt([staged, staged]))).toBe("DROP_SOURCE_REFUSED");
	expect(existsSync(staged)).toBe(true);
	expect(existsSync(drops)).toBe(false);
	expect(codeOf(() => adoptDroppedFiles({ workspaceId: "nope", paths: [staged] }))).toBe("uncoded");
});

test("a drops folder that is a symlink or not a folder is refused", () => {
	const staged = stage("ok.png");
	const elsewhere = join(dataDir, "elsewhere");
	mkdirSync(elsewhere);
	symlinkSync(elsewhere, drops);
	expect(codeOf(() => adopt([staged]))).toBe("DROP_FOLDER_REFUSED");
	expect(readdirSync(elsewhere)).toEqual([]);

	rmSync(drops);
	mkdirSync(join(root, "real"));
	symlinkSync(join(root, "real"), drops);
	expect(codeOf(() => adopt([staged]))).toBe("DROP_FOLDER_REFUSED");

	rmSync(drops);
	writeFileSync(drops, "a file");
	expect(codeOf(() => adopt([staged]))).toBe("DROP_FOLDER_REFUSED");
	expect(existsSync(staged)).toBe(true);
});

test("a move across devices copies the file and removes the staged one", () => {
	const staged = stage("far.png", "bytes");
	const target = join(dataDir, "far.png");
	writeFileSync(target, "");
	moveFile(staged, target, () => {
		throw Object.assign(new Error("cross-device link"), { code: "EXDEV" });
	});
	expect(readFileSync(target, "utf8")).toBe("bytes");
	expect(existsSync(staged)).toBe(false);

	const other = stage("other.png");
	expect(() =>
		moveFile(other, join(dataDir, "other.png"), () => {
			throw Object.assign(new Error("denied"), { code: "EACCES" });
		}),
	).toThrow("denied");
	expect(existsSync(other)).toBe(true);
});
