import {
	closeSync,
	copyFileSync,
	lstatSync,
	mkdirSync,
	openSync,
	realpathSync,
	renameSync,
	rmdirSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { MAX_DROPPED_PATHS } from "@thinkrail/contracts";
import { CodedError } from "@thinkrail/shared/codedError";
import { dataDir, loadWorkspaces } from "../persistence";

export const WORKSPACE_DROPS_DIR = ".thinkrail-drops";
const MAX_NAME_ATTEMPTS = 10_000;

export function dropStagingDir(): string {
	return join(dataDir(), "drop-staging");
}

function isStrictlyInside(root: string, candidate: string): boolean {
	const rel = relative(root, candidate);
	return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function errorCode(error: unknown): unknown {
	return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function refusedSource(): CodedError {
	return new CodedError("DROP_SOURCE_REFUSED", "A dropped file is not a staged drop");
}

function stagedSource(realStaging: string, path: unknown): string {
	if (typeof path !== "string" || !isAbsolute(path)) throw refusedSource();
	let real: string;
	try {
		real = realpathSync(path);
	} catch {
		throw refusedSource();
	}
	if (!isStrictlyInside(realStaging, real) || !lstatSync(real).isFile()) throw refusedSource();
	return real;
}

function dropsFolder(root: string): string {
	const folder = join(root, WORKSPACE_DROPS_DIR);
	try {
		mkdirSync(folder);
	} catch (error) {
		if (errorCode(error) !== "EEXIST") throw error;
	}
	if (
		!lstatSync(folder).isDirectory() ||
		realpathSync(folder) !== join(realpathSync(root), WORKSPACE_DROPS_DIR)
	) {
		throw new CodedError("DROP_FOLDER_REFUSED", `${WORKSPACE_DROPS_DIR} is not a worktree folder`);
	}
	try {
		writeFileSync(join(folder, ".gitignore"), "*\n", { flag: "wx" });
	} catch (error) {
		if (errorCode(error) !== "EEXIST") throw error;
	}
	return folder;
}

export function numberedName(name: string, attempt: number): string {
	if (attempt === 1) return name;
	const extension = extname(name);
	return `${name.slice(0, name.length - extension.length)} ${attempt}${extension}`;
}

function reserveTarget(folder: string, name: string): string {
	for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
		const target = join(folder, numberedName(name, attempt));
		try {
			closeSync(openSync(target, "wx"));
			return target;
		} catch (error) {
			if (errorCode(error) !== "EEXIST") throw error;
		}
	}
	throw new CodedError("DROP_FOLDER_REFUSED", `No free name for ${name}`);
}

export function moveFile(source: string, target: string, rename = renameSync): void {
	try {
		rename(source, target);
		return;
	} catch (error) {
		if (errorCode(error) !== "EXDEV") throw error;
	}
	copyFileSync(source, target);
	unlinkSync(source);
}

function removeEmptyParents(realStaging: string, source: string): void {
	for (let dir = dirname(source); isStrictlyInside(realStaging, dir); dir = dirname(dir)) {
		try {
			rmdirSync(dir);
		} catch {
			return;
		}
	}
}

export function adoptDroppedFiles(params: { workspaceId: string; paths: readonly string[] }): {
	paths: string[];
} {
	const workspace = loadWorkspaces().find((candidate) => candidate.id === params.workspaceId);
	if (!workspace) throw new Error(`Unknown workspace: ${params.workspaceId}`);
	if (!Array.isArray(params.paths) || params.paths.length > MAX_DROPPED_PATHS) {
		throw refusedSource();
	}
	let realStaging: string;
	try {
		realStaging = realpathSync(dropStagingDir());
	} catch {
		throw refusedSource();
	}
	const sources = params.paths.map((path) => stagedSource(realStaging, path));
	if (new Set(sources).size !== sources.length) throw refusedSource();
	const folder = dropsFolder(workspace.worktreePath);
	return {
		paths: sources.map((source) => {
			const target = reserveTarget(folder, basename(source));
			try {
				moveFile(source, target);
			} catch (error) {
				rmSync(target, { force: true });
				throw error;
			}
			removeEmptyParents(realStaging, source);
			return target;
		}),
	};
}
