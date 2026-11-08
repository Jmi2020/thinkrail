import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DROP_STAGING_MAX_AGE_MS,
	enableNativeFileDrops,
	type FilePromiseSdk,
	pruneDropStaging,
	readFilePromiseSdk,
} from "./fileDropStaging";

function sdk(accepts: boolean): FilePromiseSdk & { directories: (string | null)[] } {
	const directories: (string | null)[] = [];
	return {
		directories,
		setFilePromiseDirectory: (directory) => {
			directories.push(directory);
			return accepts;
		},
	};
}

describe("readFilePromiseSdk", () => {
	test("finds the patched SDK's setter and calls it on BrowserView", () => {
		const calls: unknown[] = [];
		const patchedBrowserView = {
			setFilePromiseDirectory(this: unknown, directory: string | null): boolean {
				calls.push([this, directory]);
				return true;
			},
		};
		const found = readFilePromiseSdk(patchedBrowserView);
		expect(found?.setFilePromiseDirectory("/staging")).toBe(true);
		expect(calls).toEqual([[patchedBrowserView, "/staging"]]);
	});

	test("reports a stock SDK, and a setter that does not answer true, as unsupported", () => {
		expect(readFilePromiseSdk(class StockBrowserView {})).toBeNull();
		expect(readFilePromiseSdk({ setFilePromiseDirectory: "no" })).toBeNull();
		expect(
			readFilePromiseSdk({ setFilePromiseDirectory: () => 1 })?.setFilePromiseDirectory("/s"),
		).toBe(false);
	});
});

describe("enableNativeFileDrops", () => {
	test("a patched macOS SDK takes the staging folder and turns native drops on", () => {
		const patched = sdk(true);
		expect(enableNativeFileDrops("darwin", patched, () => "/real/staging")).toEqual({
			stagingDirectory: "/real/staging",
		});
		expect(patched.directories).toEqual(["/real/staging"]);
	});

	test("anything else keeps the drag-pasteboard fallback and creates no staging folder", () => {
		let created = 0;
		const create = () => {
			created += 1;
			return "/real/staging";
		};
		expect(enableNativeFileDrops("darwin", null, create)).toBeNull();
		expect(enableNativeFileDrops("linux", sdk(true), create)).toBeNull();
		expect(enableNativeFileDrops("win32", sdk(true), create)).toBeNull();
		expect(created).toBe(0);

		const refusing = sdk(false);
		expect(enableNativeFileDrops("darwin", refusing, create)).toBeNull();
		expect(refusing.directories).toEqual(["/real/staging"]);

		const unused = sdk(true);
		expect(enableNativeFileDrops("darwin", unused, () => null)).toBeNull();
		expect(unused.directories).toEqual([]);
	});
});

describe("pruneDropStaging", () => {
	let root: string;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "thinkrail-drop-staging-"));
	});
	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	test("removes drops older than a day and keeps newer ones", () => {
		const now = Date.now();
		const age = (name: string, ms: number) => {
			const seconds = (now - ms) / 1000;
			utimesSync(join(root, name), seconds, seconds);
		};
		mkdirSync(join(root, "old", "0"), { recursive: true });
		writeFileSync(join(root, "old", "0", "shot.png"), "x");
		age("old", DROP_STAGING_MAX_AGE_MS + 60_000);
		mkdirSync(join(root, "fresh", "0"), { recursive: true });
		age("fresh", DROP_STAGING_MAX_AGE_MS - 60_000);
		writeFileSync(join(root, "stray.txt"), "x");
		age("stray.txt", DROP_STAGING_MAX_AGE_MS * 2);

		expect(pruneDropStaging(root, now).sort()).toEqual(["old", "stray.txt"]);
		expect(readdirSync(root)).toEqual(["fresh"]);
	});

	test("a missing staging folder is nothing to prune", () => {
		expect(pruneDropStaging(join(root, "missing"))).toEqual([]);
	});
});
