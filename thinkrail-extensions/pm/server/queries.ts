// The pm extension's queries, answered through the host's generic `extension.query`. They read PM's
// `todos.json` (written only by the PM daemon) and write click files into this extension's own data folder,
// which the daemon reads. Building the table does no I/O.

import { join } from "node:path";
import type { ExtensionHostServices, ExtensionQuery } from "@thinkrail/extension-api/server";
import {
	BADGE,
	type BadgeResult,
	type DaemonLiveness,
	LIST,
	type ListParams,
	type ListResult,
	PM_API_VERSION,
	RESOLVE,
	type ResolveAction,
	type ResolveResult,
	type ScopeMode,
	STATUS,
	type StatusResult,
	type TodosFile,
} from "../api.ts";
import { ClickError, contentStamp, writeResolution } from "./clicks.ts";
import { badgeCount, scopeTodos } from "./scope.ts";
import { daemonLiveness, makeTodosReader, pmStateDir } from "./todos.ts";

const MODES = new Set<ScopeMode>(["auto", "project", "all"]);
const ACTIONS = new Set<ResolveAction>(["done", "dismiss", "answer", "reopen"]);
const MAX_PARAM = 400;

type Obj = Record<string, unknown>;

function asObj(v: unknown, method: string): Obj {
	if (v === null || typeof v !== "object" || Array.isArray(v))
		throw new Error(`Invalid ${method} params`);
	return v as Obj;
}

function projectIdParam(v: unknown, method: string): string | null {
	if (v === null || v === undefined) return null;
	if (typeof v === "string" && v.length > 0 && v.length <= MAX_PARAM) return v;
	throw new Error(`Invalid ${method} params`);
}

function listParams(v: unknown): ListParams {
	const o = asObj(v, LIST);
	const mode = o.mode ?? "auto";
	if (!MODES.has(mode as ScopeMode)) throw new Error(`Invalid ${LIST} params`);
	if (o.since !== undefined && (typeof o.since !== "string" || o.since.length > 64))
		throw new Error(`Invalid ${LIST} params`);
	return {
		projectId: projectIdParam(o.projectId, LIST),
		mode: mode as ScopeMode,
		includeResolved: o.includeResolved === true,
		...(typeof o.since === "string" ? { since: o.since } : {}),
	};
}

function liveness(file: TodosFile): DaemonLiveness {
	const { alive, ageMs } = daemonLiveness(file, Date.now());
	return { alive, ageMs, machine: file.hub.machine, pid: file.hub.daemonPid };
}

/** For tests: the same table over an explicit PM state folder. */
export function pmQueriesWith(
	host: ExtensionHostServices,
	opts: { stateDir: string },
): Readonly<Record<string, ExtensionQuery>> {
	const todosPath = join(opts.stateDir, "todos.json");
	const resolutionsDir = join(host.dataDir, "resolutions");
	let reader: ReturnType<typeof makeTodosReader> | undefined;
	host.signal.addEventListener("abort", () => {
		reader = undefined;
	});
	const read = () => {
		reader ??= makeTodosReader(todosPath);
		return reader();
	};

	const list: ExtensionQuery = (params): ListResult => {
		const p = listParams(params);
		const r = read();
		switch (r.kind) {
			case "missing":
				return { apiVersion: PM_API_VERSION, kind: "missing", todosPath };
			case "unreadable":
				return { apiVersion: PM_API_VERSION, kind: "unreadable", todosPath, error: r.error };
			case "schema":
				return { apiVersion: PM_API_VERSION, kind: "schema", schema: r.schema };
		}
		const view = scopeTodos(r.file, p.projectId, p.mode);
		if (!p.includeResolved) view.resolved = [];
		const daemon = liveness(r.file);
		// The stamp covers what the panel shows, not PM's `rev` or the heartbeat time (rewritten every few
		// seconds without changing anything visible); liveness flips are included.
		const stamp = contentStamp({ view, alive: daemon.alive });
		if (p.since === stamp) return { apiVersion: PM_API_VERSION, kind: "unchanged", stamp };
		return { apiVersion: PM_API_VERSION, kind: "ok", stamp, daemon, view };
	};

	const resolve: ExtensionQuery = (params): ResolveResult => {
		const o = asObj(params, RESOLVE);
		const action = o.action as ResolveAction;
		if (!ACTIONS.has(action))
			return {
				apiVersion: PM_API_VERSION,
				ok: false,
				code: "invalid",
				field: "action",
				message: "Unknown action.",
			};
		const todoId = typeof o.todoId === "string" ? o.todoId : "";
		const r = read();
		if (r.kind !== "ok") {
			return {
				apiVersion: PM_API_VERSION,
				ok: false,
				code: "unavailable",
				message: "PM's to-do file can't be read right now.",
			};
		}
		if (!r.file.items.some((i) => i.id === todoId)) {
			return {
				apiVersion: PM_API_VERSION,
				ok: false,
				code: "unknown_todo",
				message: "PM doesn't list that to-do any more.",
			};
		}
		host.signal.throwIfAborted();
		try {
			const out = writeResolution(resolutionsDir, {
				todoId,
				action,
				note: o.note as string | null | undefined,
				answer: o.answer as string | null | undefined,
			});
			return { apiVersion: PM_API_VERSION, ok: true, ...out };
		} catch (e) {
			if (e instanceof ClickError)
				return {
					apiVersion: PM_API_VERSION,
					ok: false,
					code: "invalid",
					field: e.field,
					message: e.message,
				};
			throw e;
		}
	};

	const badge: ExtensionQuery = (params): BadgeResult => {
		const o = asObj(params, BADGE);
		const projectId = projectIdParam(o.projectId, BADGE);
		const r = read();
		return { count: r.kind === "ok" ? badgeCount(r.file, projectId, "auto") : 0 };
	};

	const status: ExtensionQuery = (): StatusResult => {
		const r = read();
		return {
			apiVersion: PM_API_VERSION,
			todosPath,
			resolutionsDir,
			file: r.kind,
			rev: r.kind === "ok" ? r.file.rev : undefined,
			daemon: r.kind === "ok" ? liveness(r.file) : undefined,
		};
	};

	return { [LIST]: list, [RESOLVE]: resolve, [STATUS]: status, [BADGE]: badge };
}

/** The query table the host builds lazily. Builds nothing on disk. */
export function pmQueries(host: ExtensionHostServices): Readonly<Record<string, ExtensionQuery>> {
	return pmQueriesWith(host, { stateDir: pmStateDir(process.env) });
}
