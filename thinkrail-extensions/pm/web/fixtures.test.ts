// Builders shared by the web half's tests (no tests of its own).

import type { PanelHost } from "@thinkrail/extension-api/web";
import {
	type DaemonLiveness,
	type GroupView,
	type Item,
	PM_API_VERSION,
	type ResolvedRow,
	type ScopedView,
} from "../api";
import type { PollSnapshot, Shown } from "./poller";

const noop = () => {};

export function fakeHost(overrides: Partial<PanelHost> = {}): PanelHost {
	return {
		query: () => new Promise(() => {}),
		openChat: noop,
		openPanel: noop,
		renderToolCall: () => null,
		openFile: noop,
		scope: { workspaceId: "w1", projectId: "p1" },
		hostProtocol: 130,
		hostApiVersion: PM_API_VERSION,
		...overrides,
	};
}

export function item(id: string, overrides: Partial<Item> = {}): Item {
	return {
		id,
		kind: "action",
		category: "question",
		title: `Item ${id}`,
		options: [],
		blocking: false,
		priority: "normal",
		group: "m:s1",
		createdAt: "2026-12-13T20:00:00Z",
		status: "open",
		notes: [],
		askedCount: 1,
		...overrides,
	};
}

export function group(key: string, items: Item[], overrides: Partial<GroupView> = {}): GroupView {
	return {
		key,
		title: `m · ${key}`,
		session: `m · ${key}`,
		state: "working",
		noProject: false,
		items,
		...overrides,
	};
}

export function resolved(id: string, overrides: Partial<ResolvedRow> = {}): ResolvedRow {
	return {
		...item(id, { status: "answered" }),
		groupTitle: "m · s1",
		sessionId: "s1-session",
		resolution: { action: "answer", answer: "yes", by: "user:panel", at: "2026-12-13T20:05:00Z" },
		...overrides,
	};
}

export function scoped(groups: GroupView[], overrides: Partial<ScopedView> = {}): ScopedView {
	const open = groups.flatMap((g) => g.items);
	return {
		inPmProject: false,
		effective: "project",
		groups,
		resolved: [],
		counts: {
			actions: open.filter((i) => i.kind === "action").length,
			infos: open.filter((i) => i.kind === "info").length,
		},
		...overrides,
	};
}

export const ALIVE: DaemonLiveness = { alive: true, ageMs: 1000, machine: "m", pid: 42 };

export function okAnswer(view: ScopedView, stamp = "stamp-1", daemon: DaemonLiveness = ALIVE) {
	return { apiVersion: PM_API_VERSION, kind: "ok", stamp, daemon, view };
}

export function shownOk(view: ScopedView, daemon: DaemonLiveness = ALIVE): Shown {
	return { kind: "ok", stamp: "stamp-1", daemon, view, receivedAt: 1_000_000 };
}

export function snapshotOf(
	shown: Shown | null,
	overrides: Partial<PollSnapshot> = {},
): PollSnapshot {
	return { shown, problem: null, busy: false, answeredAt: 1_000_000, ...overrides };
}

export class CodedError extends Error {
	readonly code: string;
	constructor(code: string) {
		super(code);
		this.code = code;
	}
}
