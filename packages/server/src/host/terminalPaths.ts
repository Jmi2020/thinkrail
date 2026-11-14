import { homedir } from "node:os";
import { isAbsolute, join, type ParsedPath, parse, resolve, sep } from "node:path";
import {
	MAX_TERMINAL_PATH_CANDIDATES,
	MAX_TERMINAL_PATH_LENGTH,
	type ResourceMeta,
	type TerminalPathTarget,
} from "@thinkrail/contracts";
import { isExternalFile, readExternalFile, worktreeEntryKind } from "../fs";
import { terminalCwds } from "../terminal";
import { getWorkspace, matchWorkspacePaths } from "../workspaces";

export interface TerminalPathScope {
	workspaceId: string;
	cwds: () => Promise<readonly string[]>;
}

const NO_TARGET: TerminalPathTarget = { kind: null, relPath: null };

function assertPathCandidates(candidates: unknown): asserts candidates is readonly string[] {
	if (
		!Array.isArray(candidates) ||
		candidates.length > MAX_TERMINAL_PATH_CANDIDATES ||
		!candidates.every(
			(candidate) =>
				typeof candidate === "string" &&
				candidate.length > 0 &&
				candidate.length <= MAX_TERMINAL_PATH_LENGTH,
		)
	) {
		throw new Error("Invalid path candidates");
	}
}

function expandHome(path: string, home: string): string {
	if (path === "~") return home;
	if (path.startsWith("~/") || (sep === "\\" && path.startsWith("~\\"))) {
		return join(home, path.slice(2));
	}
	return path;
}

function networkRoot(path: string, parsePath: (path: string) => ParsedPath): string | null {
	const { root } = parsePath(path);
	return /^[\\/]{2}/.test(root) ? root.toLowerCase() : null;
}

export function reachesForeignNetworkRoot(
	path: string,
	worktreeRoot: string,
	parsePath: (path: string) => ParsedPath = parse,
): boolean {
	const unc = networkRoot(path, parsePath);
	return unc !== null && unc !== networkRoot(worktreeRoot, parsePath);
}

export async function locateTerminalPaths(
	scope: TerminalPathScope,
	candidates: readonly string[],
	options: { home?: string; external?: boolean } = {},
): Promise<TerminalPathTarget[]> {
	const root = getWorkspace(scope.workspaceId).worktreePath;
	const home = options.home ?? homedir();
	const expanded = candidates.map((candidate) => expandHome(candidate, home));
	const cwds = expanded.every((path) => isAbsolute(path))
		? []
		: await scope.cwds().catch((): readonly string[] => []);
	const bases = [...new Set([...cwds.filter((base) => isAbsolute(base)), root])];
	const attempts = expanded.map((path) =>
		(isAbsolute(path) ? [resolve(path)] : bases.map((base) => resolve(base, path))).filter(
			(attempt) => !reachesForeignNetworkRoot(attempt, root),
		),
	);
	const tried = [...new Set(attempts.flat())];
	const owners = await matchWorkspacePaths(tried);
	const ownerOf = new Map(tried.map((path, index) => [path, owners[index] ?? null]));
	return attempts.map((paths): TerminalPathTarget => {
		for (const path of paths) {
			const owner = ownerOf.get(path);
			if (!owner || owner.workspace?.id !== scope.workspaceId) continue;
			const kind = worktreeEntryKind(root, owner.relativePath);
			if (kind) return { kind, relPath: owner.relativePath };
		}
		if (options.external !== true) return NO_TARGET;
		const outside = paths.find((path) => ownerOf.get(path) === null && isExternalFile(path));
		return outside ? { kind: "externalFile", relPath: null, absPath: outside } : NO_TARGET;
	});
}

export async function resolveTerminalPaths(
	id: string,
	candidates: unknown,
	caller: string,
	external = false,
): Promise<TerminalPathTarget[]> {
	assertPathCandidates(candidates);
	const scope = terminalCwds(id, caller);
	if (!scope) throw new Error("Unknown terminal");
	return locateTerminalPaths(scope, candidates, { external });
}

export async function readTerminalExternalFile(
	workspaceId: string,
	path: string,
): Promise<{ content: string; meta: ResourceMeta }> {
	const root = getWorkspace(workspaceId).worktreePath;
	if (typeof path !== "string" || !isAbsolute(path)) {
		throw new Error("An external file is read by its absolute path");
	}
	const abs = resolve(path);
	if (reachesForeignNetworkRoot(abs, root)) {
		throw new Error("A path on another network share is not read");
	}
	const [owner] = await matchWorkspacePaths([abs]);
	if (owner) throw new Error("The path belongs to an open workspace");
	return readExternalFile(abs);
}
