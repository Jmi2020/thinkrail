// Reading PM's `todos.json` (written only by the PM daemon). Tolerant on purpose: a newer daemon may write
// values this panel doesn't know, and one odd item must never hide the rest.

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type Kind = "action" | "info";
export type Category =
	| "sudo"
	| "permission"
	| "question"
	| "hardware"
	| "review"
	| "finished"
	| "finding"
	| "handoff"
	| "decision"
	| "alert"
	| "other";
export type Priority = "low" | "normal" | "urgent";
export type Status = "open" | "done" | "answered" | "dismissed" | "auto_resolved" | "expired" | "superseded" | "withdrawn";

export interface Resolution {
	action: string;
	answer?: string;
	note?: string;
	by: string;
	at: string;
	delivered?: { via: string; to?: string; at: string };
	deliveryState?: string;
}

export interface Note {
	text: string;
	by: string;
	at: string;
}

export interface Item {
	id: string;
	kind: Kind;
	category: Category;
	title: string;
	why?: string;
	detail?: string;
	command?: { text: string; runOn?: string };
	options: string[];
	assumed?: string;
	blocking: boolean;
	priority: Priority;
	group: string;
	createdAt: string;
	updatedAt?: string;
	status: Status;
	resolution?: Resolution;
	notes: Note[];
	askedCount: number;
}

export interface Group {
	key: string;
	machine: string;
	kind: string;
	sessionId?: string;
	sessionName?: string;
	jobId?: string;
	state: string;
	lastSeen: string;
	projectIds: string[];
}

export interface TodosFile {
	schema: 1;
	rev: number;
	updatedAt: string;
	hub: { machine: string; daemonPid: number; heartbeatAt: string };
	pm: { sessionIds: string[]; projectIds: string[] };
	groups: Record<string, Group>;
	items: Item[];
}

export type ReadResult =
	| { kind: "ok"; file: TodosFile }
	| { kind: "missing" }
	| { kind: "unreadable"; error: string }
	| { kind: "schema"; schema: unknown };

const CATEGORIES = new Set<Category>([
	"sudo",
	"permission",
	"question",
	"hardware",
	"review",
	"finished",
	"finding",
	"handoff",
	"decision",
	"alert",
	"other",
]);
const PRIORITIES = new Set<Priority>(["low", "normal", "urgent"]);
const STATUSES = new Set<Status>(["open", "done", "answered", "dismissed", "auto_resolved", "expired", "superseded", "withdrawn"]);

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj | undefined {
	return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined;
}

/** A non-blank string, else undefined (whitespace-only counts as missing). */
function str(v: unknown): string | undefined {
	return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

function strs(v: unknown): string[] {
	return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function parseResolution(v: unknown): Resolution | undefined {
	const r = obj(v);
	const by = str(r?.by);
	const at = str(r?.at);
	if (!r || !by || !at) return undefined;
	const d = obj(r.delivered);
	const via = str(d?.via);
	const dAt = str(d?.at);
	return {
		action: str(r.action) ?? "done",
		answer: str(r.answer),
		note: str(r.note),
		by,
		at,
		delivered: d && via && dAt ? { via, to: str(d.to), at: dAt } : undefined,
		deliveryState: str(r.delivery_state),
	};
}

function parseItem(v: unknown): Item | undefined {
	const i = obj(v);
	if (!i) return undefined;
	const id = str(i.id);
	const title = str(i.title);
	const createdAt = str(i.created_at);
	const kind = i.kind === "action" || i.kind === "info" ? i.kind : undefined;
	if (!id || !title || !createdAt || !kind) return undefined;
	const rawStatus = i.status === undefined || i.status === null ? "open" : i.status;
	if (!STATUSES.has(rawStatus as Status)) return undefined;
	const command = obj(i.command);
	const cmdText = str(command?.text);
	return {
		id,
		kind,
		category: CATEGORIES.has(i.category as Category) ? (i.category as Category) : "other",
		title,
		why: str(i.why),
		detail: str(i.detail),
		command: cmdText ? { text: cmdText, runOn: str(command?.run_on) } : undefined,
		options: strs(i.options),
		assumed: str(i.assumed),
		blocking: i.blocking === true,
		priority: PRIORITIES.has(i.priority as Priority) ? (i.priority as Priority) : "normal",
		group: str(i.group) ?? "",
		createdAt,
		updatedAt: str(i.updated_at),
		status: rawStatus as Status,
		resolution: parseResolution(i.resolution),
		notes: (Array.isArray(i.notes) ? i.notes : []).flatMap((n) => {
			const o = obj(n);
			const text = str(o?.text);
			return o && text ? [{ text, by: str(o.by) ?? "", at: str(o.at) ?? "" }] : [];
		}),
		askedCount: typeof i.asked_count === "number" && i.asked_count > 0 ? i.asked_count : 1,
	};
}

/** Parse the text of `todos.json`. The schema is checked first; anything else wrong is "unreadable". */
export function parseTodos(text: string): ReadResult {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		return { kind: "unreadable", error: String(e) };
	}
	const root = obj(raw);
	if (!root) return { kind: "unreadable", error: "not a JSON object" };
	if (root.schema !== 1) return { kind: "schema", schema: root.schema };
	const hub = obj(root.hub) ?? {};
	const pm = obj(root.pm) ?? {};
	const groups: Record<string, Group> = {};
	for (const [key, value] of Object.entries(obj(root.groups) ?? {})) {
		const g = obj(value);
		if (!g) continue;
		groups[key] = {
			key,
			machine: str(g.machine) ?? "",
			kind: str(g.kind) ?? "",
			sessionId: str(g.session_id),
			sessionName: str(g.session_name),
			jobId: str(g.job_id),
			state: str(g.state) ?? "unknown",
			lastSeen: str(g.last_seen) ?? "",
			projectIds: strs(g.thinkrail_project_ids),
		};
	}
	const items = (Array.isArray(root.items) ? root.items : []).flatMap((v) => {
		const it = parseItem(v);
		return it ? [it] : [];
	});
	return {
		kind: "ok",
		file: {
			schema: 1,
			rev: typeof root.rev === "number" ? root.rev : 0,
			updatedAt: str(root.updated_at) ?? "",
			hub: {
				machine: str(hub.machine) ?? "",
				daemonPid: typeof hub.daemon_pid === "number" ? hub.daemon_pid : 0,
				heartbeatAt: str(hub.heartbeat_at) ?? "",
			},
			pm: {
				sessionIds: (Array.isArray(pm.sessions) ? pm.sessions : []).flatMap((s) => {
					const id = str(obj(s)?.session_id);
					return id ? [id] : [];
				}),
				projectIds: strs(pm.thinkrail_project_ids),
			},
			groups,
			items,
		},
	};
}

/**
 * A reader that re-parses only when the file changed (inode, size, modification time). A missing file is
 * "missing"; anything else wrong is "unreadable".
 */
export function makeTodosReader(path: string): () => ReadResult {
	let last: { key: string; result: ReadResult } | undefined;
	return () => {
		let key: string;
		try {
			const st = statSync(path);
			key = `${st.ino}:${st.size}:${st.mtimeMs}`;
		} catch (e) {
			const code = (e as NodeJS.ErrnoException).code;
			return code === "ENOENT" ? { kind: "missing" } : { kind: "unreadable", error: String(e) };
		}
		if (last && last.key === key) return last.result;
		let result: ReadResult;
		try {
			result = parseTodos(readFileSync(path, "utf8"));
		} catch (e) {
			const code = (e as NodeJS.ErrnoException).code;
			result = code === "ENOENT" ? { kind: "missing" } : { kind: "unreadable", error: String(e) };
		}
		last = { key, result };
		return result;
	};
}

/** Where PM keeps its state: `PM_STATE_DIR`, else `$XDG_STATE_HOME/pm`, else `~/.local/state/pm`. */
export function pmStateDir(env: Record<string, string | undefined>): string {
	if (env.PM_STATE_DIR) return env.PM_STATE_DIR;
	if (env.XDG_STATE_HOME) return join(env.XDG_STATE_HOME, "pm");
	return join(env.HOME ?? "", ".local/state/pm");
}

/** The daemon counts as alive when its heartbeat is at most this old. */
export const HEARTBEAT_MAX_AGE_MS = 15_000;

export function daemonLiveness(file: TodosFile, now: number): { alive: boolean; ageMs: number | null } {
	const t = Date.parse(file.hub.heartbeatAt);
	if (Number.isNaN(t)) return { alive: false, ageMs: null };
	const ageMs = Math.max(0, now - t);
	return { alive: ageMs <= HEARTBEAT_MAX_AGE_MS, ageMs };
}
