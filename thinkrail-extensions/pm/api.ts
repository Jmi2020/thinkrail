// The pm extension's contract, shared by its server and web halves (type-only, plus the API version).

export const PM_API_VERSION = 1;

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
export type Status =
	| "open"
	| "done"
	| "answered"
	| "dismissed"
	| "auto_resolved"
	| "expired"
	| "superseded"
	| "withdrawn"
	/** A status this panel doesn't know (a newer daemon): listed with the open items so nothing is hidden, but not
	 * counted in the badge, since it may be a closed state. Mirrors pm-proto's `Status::Unknown`. */
	| "unknown";

export interface Resolution {
	action: string;
	answer?: string | undefined;
	note?: string | undefined;
	by: string;
	at: string;
	delivered?: { via: string; to?: string | undefined; at: string } | undefined;
	deliveryState?: string | undefined;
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
	why?: string | undefined;
	detail?: string | undefined;
	command?: { text: string; runOn?: string | undefined } | undefined;
	options: string[];
	assumed?: string | undefined;
	blocking: boolean;
	priority: Priority;
	group: string;
	createdAt: string;
	updatedAt?: string | undefined;
	status: Status;
	resolution?: Resolution | undefined;
	notes: Note[];
	askedCount: number;
}

export interface Group {
	key: string;
	machine: string;
	kind: string;
	sessionId?: string | undefined;
	sessionName?: string | undefined;
	jobId?: string | undefined;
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

export type ScopeMode = "auto" | "project" | "all";

export interface GroupView {
	key: string;
	/** "No project" for a group mapped to no project, else the session's name (as `session`). */
	title: string;
	/** `<machine> · <session name, else job id, else kind>`, also for a group mapped to no project. */
	session: string;
	state: string;
	noProject: boolean;
	items: Item[];
}

export interface ResolvedRow extends Item {
	groupTitle: string;
	/** The group's Claude Code session id, when it is a session (for the panel's resume command). */
	sessionId?: string | undefined;
}

export interface ScopedView {
	inPmProject: boolean;
	effective: "project" | "all";
	groups: GroupView[];
	resolved: ResolvedRow[];
	counts: { actions: number; infos: number };
}

export interface DaemonLiveness {
	alive: boolean;
	ageMs: number | null;
	machine: string;
	pid: number;
}

export interface ListParams {
	projectId: string | null;
	mode: ScopeMode;
	includeResolved: boolean;
	since?: string | undefined;
}

export type ListResult =
	| { apiVersion: number; kind: "ok"; stamp: string; daemon: DaemonLiveness; view: ScopedView }
	| { apiVersion: number; kind: "unchanged"; stamp: string }
	| { apiVersion: number; kind: "missing"; todosPath: string }
	| { apiVersion: number; kind: "unreadable"; todosPath: string; error: string }
	| { apiVersion: number; kind: "schema"; schema: unknown };

export type ResolveAction = "done" | "dismiss" | "answer" | "reopen";

export interface ResolveParams {
	todoId: string;
	action: ResolveAction;
	note?: string | null | undefined;
	answer?: string | null | undefined;
}

export type ResolveResult =
	| { apiVersion: number; ok: true; id: string; at: string }
	| {
			apiVersion: number;
			ok: false;
			code: "invalid" | "unknown_todo" | "unavailable";
			field?: string;
			message: string;
	  };

export interface BadgeResult {
	count: number;
}

export interface StatusResult {
	apiVersion: number;
	todosPath: string;
	resolutionsDir: string;
	file: "ok" | "missing" | "unreadable" | "schema";
	rev?: number | undefined;
	daemon?: DaemonLiveness | undefined;
}

/** Query names. */
export const LIST = "todos.list";
export const RESOLVE = "todos.resolve";
export const STATUS = "todos.status";
export const BADGE = "todos.badge";
