import type { PanelHost } from "@thinkrail/extension-api/web";
import { type DaemonLiveness, LIST, type ScopedView, type ScopeMode } from "../api";
import { listParams, type Problem, problemOf, readListResult } from "./load";

/** The pause after each answer before the next ask (not a fixed interval). */
export const POLL_MS = 2000;

/** The longest pause between asks while they keep failing. */
export const MAX_BACKOFF_MS = 30_000;

export interface PollParams {
	readonly projectId: string;
	readonly mode: ScopeMode;
}

/** The last answer the panel shows. `receivedAt` dates the daemon's heartbeat age. */
export type Shown =
	| {
			readonly kind: "ok";
			readonly stamp: string;
			readonly daemon: DaemonLiveness;
			readonly view: ScopedView;
			readonly receivedAt: number;
	  }
	| { readonly kind: "missing"; readonly todosPath: string }
	| { readonly kind: "unreadable"; readonly todosPath: string; readonly error: string }
	| { readonly kind: "schema"; readonly schema: unknown };

export interface PollSnapshot {
	/** The last answer shown; null before the first. */
	readonly shown: Shown | null;
	/** Why the last ask failed; the loop waits for `retry` or `refresh` then. */
	readonly problem: Problem | null;
	/** An ask for new params (or a retry) is on its way; the shown answer stays meanwhile. */
	readonly busy: boolean;
	/** When the last answer of any kind (also `unchanged`) came. */
	readonly answeredAt: number | null;
}

export const INITIAL_SNAPSHOT: PollSnapshot = {
	shown: null,
	problem: null,
	busy: false,
	answeredAt: null,
};

export interface Poller {
	/** Other params: aborts the ask in flight and asks again at once, the shown list kept meanwhile. */
	setParams(params: PollParams): void;
	/** Asks now (after a click), aborting the ask in flight; restarts a loop a failure stopped. */
	refresh(): void;
	/** Retry: forgets the stamp, aborts the ask in flight and asks again at once. */
	retry(): void;
	/** Aborts the ask in flight and stops polling and listening. */
	stop(): void;
}

export interface PollerOptions {
	readonly query: PanelHost["query"];
	readonly params: PollParams;
	readonly onChange: (snapshot: PollSnapshot) => void;
	readonly now?: () => number;
}

function hidden(): boolean {
	return typeof document !== "undefined" && document.hidden;
}

function shownOf(
	result: Exclude<NonNullable<ReturnType<typeof readListResult>>, { kind: "unchanged" }>,
	at: number,
): Shown {
	switch (result.kind) {
		case "ok":
			return {
				kind: "ok",
				stamp: result.stamp,
				daemon: result.daemon,
				view: result.view,
				receivedAt: at,
			};
		case "missing":
			return { kind: "missing", todosPath: result.todosPath };
		case "unreadable":
			return { kind: "unreadable", todosPath: result.todosPath, error: result.error };
		case "schema":
			return { kind: "schema", schema: result.schema };
	}
}

/**
 * Polls `todos.list` 2 s after each answer, only while the page is visible: a poll that came due while hidden
 * runs when the page shows again. The last stamp goes along as `since`, and an `unchanged` answer keeps the
 * shown list. A failed ask keeps the shown list and asks again, backing off from 2 s doubling to 30 s, until an
 * answer resets the pause (the panel stays open all day, so one hiccup must not freeze it). The extension
 * switched off, or an answer of another API version (`updateHost`), stops the loop until `retry` or `refresh`.
 * Starts asking at once.
 */
export function startPoller({
	query,
	params: initial,
	onChange,
	now = Date.now,
}: PollerOptions): Poller {
	let params = initial;
	let snapshot = INITIAL_SNAPSHOT;
	let since: string | null = null;
	let controller: AbortController | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let due = false;
	let stopped = false;
	let failures = 0;

	const emit = (next: Partial<PollSnapshot>) => {
		snapshot = { ...snapshot, ...next };
		onChange(snapshot);
	};

	const schedule = (delay = POLL_MS) => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			if (hidden()) due = true;
			else ask();
		}, delay);
	};

	const settle = (value: unknown) => {
		failures = 0;
		const at = now();
		const result = readListResult(value);
		if (result === null) {
			since = null;
			emit({ problem: "updateHost", busy: false, answeredAt: at });
			return;
		}
		if (result.kind === "unchanged") {
			emit({ problem: null, busy: false, answeredAt: at });
		} else {
			since = result.kind === "ok" ? result.stamp : null;
			emit({ shown: shownOf(result, at), problem: null, busy: false, answeredAt: at });
		}
		schedule();
	};

	function ask(): void {
		if (stopped) return;
		controller?.abort();
		clearTimeout(timer);
		timer = undefined;
		due = false;
		const mine = new AbortController();
		controller = mine;
		query(LIST, listParams(params.projectId, params.mode, since), mine.signal).then(
			(value) => {
				if (mine.signal.aborted || stopped) return;
				controller = null;
				settle(value);
			},
			(error: unknown) => {
				if (mine.signal.aborted || stopped) return;
				controller = null;
				const problem = problemOf(error);
				emit({ problem, busy: false });
				if (problem === "failed") {
					failures += 1;
					schedule(Math.min(POLL_MS * 2 ** (failures - 1), MAX_BACKOFF_MS));
				}
			},
		);
	}

	const onVisibility = () => {
		if (!due || hidden()) return;
		due = false;
		ask();
	};
	if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

	ask();

	return {
		setParams(next) {
			if (stopped || (next.projectId === params.projectId && next.mode === params.mode)) return;
			params = next;
			since = null;
			emit({ busy: true });
			ask();
		},
		refresh() {
			ask();
		},
		retry() {
			if (stopped) return;
			since = null;
			emit({ problem: null, busy: true });
			ask();
		},
		stop() {
			stopped = true;
			controller?.abort();
			controller = null;
			clearTimeout(timer);
			timer = undefined;
			if (typeof document !== "undefined")
				document.removeEventListener("visibilitychange", onVisibility);
		},
	};
}
