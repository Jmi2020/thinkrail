import { randomUUID } from "node:crypto";
import {
	chmodSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { FileWriteResult } from "@thinkrail/contracts";
import { classifyBytes, hashBytes, resourceMeta } from "./content";
import { resolveWorktreeEntry } from "./files";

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

function currentFile(abs: string, path: string): { bytes: Uint8Array; mode: number } | null {
	let stat: ReturnType<typeof lstatSync>;
	try {
		stat = lstatSync(abs);
	} catch (error) {
		const code =
			typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
		if (code === "ENOENT") return null;
		throw error;
	}
	if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
	return { bytes: readFileSync(abs), mode: stat.mode & 0o7777 };
}

export function writeFile(params: WriteFileParams): FileWriteResult {
	const { abs } = resolveWorktreeEntry(params.workspaceId, params.path);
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
