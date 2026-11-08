import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { NativeFileDrops } from "@thinkrail/contracts";

export const DROP_STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface FilePromiseSdk {
	setFilePromiseDirectory(directory: string | null): boolean;
}

export function readFilePromiseSdk(browserView: object): FilePromiseSdk | null {
	const setFilePromiseDirectory = Reflect.get(browserView, "setFilePromiseDirectory");
	if (typeof setFilePromiseDirectory !== "function") return null;
	return {
		setFilePromiseDirectory: (directory) =>
			Reflect.apply(setFilePromiseDirectory, browserView, [directory]) === true,
	};
}

export function enableNativeFileDrops(
	platform: NodeJS.Platform,
	sdk: FilePromiseSdk | null,
	createStaging: () => string | null,
): NativeFileDrops | null {
	if (platform !== "darwin" || !sdk) return null;
	const stagingDirectory = createStaging();
	if (stagingDirectory === null || !sdk.setFilePromiseDirectory(stagingDirectory)) return null;
	return { stagingDirectory };
}

export function pruneDropStaging(directory: string, now: number = Date.now()): string[] {
	let entries: string[];
	try {
		entries = readdirSync(directory);
	} catch {
		return [];
	}
	const removed: string[] = [];
	for (const entry of entries) {
		const path = join(directory, entry);
		try {
			if (now - lstatSync(path).mtimeMs <= DROP_STAGING_MAX_AGE_MS) continue;
			rmSync(path, { recursive: true, force: true });
			removed.push(entry);
		} catch {}
	}
	return removed;
}
