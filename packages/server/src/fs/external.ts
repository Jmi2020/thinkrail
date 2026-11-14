import {
	closeSync,
	constants,
	fstatSync,
	openSync,
	readSync,
	realpathSync,
	statSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { ResourceMeta } from "@thinkrail/contracts";
import { CodedError } from "@thinkrail/shared/codedError";
import { decodeText, resourceMeta } from "./content";

export const MAX_EXTERNAL_FILE_BYTES = 16 * 1024 * 1024;

const EXTERNAL_OPEN_FLAGS = constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOCTTY;

const SPELLING_DIFFERS_FROM_DISK = process.platform === "win32";

function underGit(path: string): boolean {
	return path.split(/[\\/]/).some((segment) => segment.toLowerCase() === ".git");
}

function externalTarget(path: string): string {
	if (typeof path !== "string" || !isAbsolute(path)) {
		throw new Error("An external file is read by its absolute path");
	}
	const abs = resolve(path);
	if (underGit(abs)) throw new Error("The .git directory is not readable");
	const real = realpathSync(abs);
	if (underGit(real) || (SPELLING_DIFFERS_FROM_DISK && underGit(realpathSync.native(real)))) {
		throw new Error("The .git directory is not readable");
	}
	return real;
}

export function isExternalFile(path: string): boolean {
	try {
		const stats = statSync(externalTarget(path));
		return stats.isFile() && stats.size <= MAX_EXTERNAL_FILE_BYTES;
	} catch {
		return false;
	}
}

function readOpenedFile(fd: number, size: number): Buffer {
	const bytes = Buffer.alloc(size);
	let filled = 0;
	while (filled < size) {
		const read = readSync(fd, bytes, filled, size - filled, filled);
		if (read === 0) break;
		filled += read;
	}
	return bytes.subarray(0, filled);
}

export function readExternalFile(path: string): { content: string; meta: ResourceMeta } {
	const real = externalTarget(path);
	if (!statSync(real).isFile()) throw new Error("Not a regular file");
	const fd = openSync(real, EXTERNAL_OPEN_FLAGS);
	try {
		const stats = fstatSync(fd);
		if (!stats.isFile()) throw new Error("Not a regular file");
		if (stats.size > MAX_EXTERNAL_FILE_BYTES) {
			throw new CodedError("FILE_TOO_LARGE", "The file is too large to open");
		}
		const bytes = readOpenedFile(fd, stats.size);
		const meta = resourceMeta(bytes, resolve(path));
		return { content: meta.text ? decodeText(bytes) : "", meta };
	} finally {
		closeSync(fd);
	}
}
