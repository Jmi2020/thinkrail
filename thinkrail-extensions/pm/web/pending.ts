import type { ResolveAction, ScopedView } from "../api";
import type { ResolveOutcome } from "./load";

/** How long a card waits for the list to reflect a click before it takes clicks again. */
export const PENDING_MS = 30_000;

/**
 * A click on a card: `sending` until the server answers, `sent` until the list reflects it, `failed` with the
 * server's message (or none: the panel's own wording) until the next click.
 */
export interface Pending {
	readonly action: ResolveAction;
	readonly at: number;
	readonly phase: "sending" | "sent" | "failed";
	readonly message: string | null;
}

export type PendingMap = Readonly<Record<string, Pending>>;

export function isResolving(mark: Pending | undefined): boolean {
	return mark !== undefined && mark.phase !== "failed";
}

function openIds(view: ScopedView): Set<string> {
	return new Set(view.groups.flatMap((group) => group.items.map((item) => item.id)));
}

/**
 * Drops the marks a list reflects (the item left the open list, or came back to it for Reopen) and those older
 * than 30 s. `view: null` only expires. Failed marks stay; the same map when nothing changed.
 */
export function settlePending(
	pending: PendingMap,
	view: ScopedView | null,
	now: number,
): PendingMap {
	const open = view ? openIds(view) : null;
	let changed = false;
	const next: Record<string, Pending> = {};
	for (const [id, mark] of Object.entries(pending)) {
		const reflected = open !== null && (mark.action === "reopen") === open.has(id);
		const expired = now - mark.at >= PENDING_MS;
		if (mark.phase !== "failed" && (reflected || expired)) changed = true;
		else next[id] = mark;
	}
	return changed ? next : pending;
}

/** The mark after the server answered the click. */
export function afterResolve(pending: PendingMap, id: string, outcome: ResolveOutcome): PendingMap {
	const mark = pending[id];
	if (outcome.kind === "ok") {
		return mark?.phase === "sending" ? { ...pending, [id]: { ...mark, phase: "sent" } } : pending;
	}
	return {
		...pending,
		[id]: {
			action: mark?.action ?? "done",
			at: mark?.at ?? 0,
			phase: "failed",
			message: outcome.kind === "refused" ? outcome.message : null,
		},
	};
}

/** When the earliest waiting mark expires, or null when none waits. */
export function nextExpiry(pending: PendingMap): number | null {
	let next: number | null = null;
	for (const mark of Object.values(pending)) {
		if (mark.phase === "failed") continue;
		const at = mark.at + PENDING_MS;
		if (next === null || at < next) next = at;
	}
	return next;
}
