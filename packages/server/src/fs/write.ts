import { randomUUID } from "node:crypto";
import {
	chmodSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	type Stats,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { FileWriteResult } from "@thinkrail/contracts";
import { classifyBytes, hashBytes, resourceMeta } from "./content";
import { resolveWorktreeFile } from "./files";

const NEW_FILE_MODE = 0o644;
const UTF8 = new TextEncoder();
const BOM = "\uFEFF";

function startsWithBom(bytes: Uint8Array): boolean {
	return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

interface WriteFileParams {
	workspaceId: string;
	path: string;
	content: string;
	expectHash: string | null;
}

export function writeFileAtomic(abs: string, bytes: Uint8Array, mode: number): void {
	const dir = dirname(abs);
	mkdirSync(dir, { recursive: true });
	const tmp = join(dir, `.thinkrail-write-${process.pid}-${randomUUID().slice(0, 8)}.tmp`);
	try {
		writeFileSync(tmp, bytes);
		chmodSync(tmp, mode);
		renameSync(tmp, abs);
	} catch (error) {
		rmSync(tmp, { force: true });
		throw error;
	}
}

function errorCode(error: unknown): unknown {
	return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function lstatOrNull(abs: string): Stats | null {
	try {
		return lstatSync(abs);
	} catch (error) {
		if (errorCode(error) === "ENOENT") return null;
		throw error;
	}
}

function writeTarget(workspaceId: string, path: string): string {
	const abs = resolveWorktreeFile(workspaceId, path);
	if (!lstatOrNull(abs)?.isSymbolicLink()) return abs;
	try {
		return realpathSync(abs);
	} catch (error) {
		if (errorCode(error) === "ENOENT") throw new Error(`${path} is a dangling symbolic link`);
		throw error;
	}
}

function currentFile(abs: string, path: string): { bytes: Uint8Array; mode: number } | null {
	const stat = lstatOrNull(abs);
	if (stat === null) return null;
	if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
	return { bytes: readFileSync(abs), mode: stat.mode & 0o7777 };
}

export function writeFile(params: WriteFileParams): FileWriteResult {
	const abs = writeTarget(params.workspaceId, params.path);
	const current = currentFile(abs, params.path);
	const currentHash = current === null ? null : hashBytes(current.bytes);
	if (currentHash !== params.expectHash) return { ok: false, reason: "stale", currentHash };
	if (current !== null && !classifyBytes(current.bytes).text) {
		throw new Error(`${params.path} is not a text file`);
	}
	const keepBom =
		current !== null && startsWithBom(current.bytes) && !params.content.startsWith(BOM);
	const bytes = UTF8.encode(keepBom ? `${BOM}${params.content}` : params.content);
	writeFileAtomic(abs, bytes, current?.mode ?? NEW_FILE_MODE);
	return { ok: true, meta: resourceMeta(bytes, params.path) };
}
