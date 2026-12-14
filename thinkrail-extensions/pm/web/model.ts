import type { GroupView, Item, ResolvedRow } from "../api";
import type { Shown } from "./poller";
import type { Filter } from "./viewState";

/** The open groups the filter keeps: each with its kept items, the groups left empty dropped. */
export function filterGroups(groups: readonly GroupView[], filter: Filter): GroupView[] {
	if (filter === "all") return [...groups];
	const kind = filter === "actions" ? "action" : "info";
	return groups.flatMap((group) => {
		const items = group.items.filter((item) => item.kind === kind);
		return items.length > 0 ? [{ ...group, items }] : [];
	});
}

export type StateTone = "warning" | "info" | "neutral";

/** Waiting and blocked sessions read amber, working and starting blue, the rest grey. */
export function stateTone(state: string): StateTone {
	if (state.startsWith("waiting") || state === "blocked") return "warning";
	if (state === "working" || state === "starting") return "info";
	return "neutral";
}

/** Which controls a card gets. */
export type CardType = "question" | "permission" | "action" | "info";

export function cardType(item: Item): CardType {
	if (item.kind === "info") return "info";
	if (item.category === "question") return "question";
	if (item.category === "permission") return "permission";
	return "action";
}

/** A POSIX shell word: single quotes, each `'` written as `'\''`. */
export function shellQuote(text: string): string {
	return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** What to paste to tell an ended session the user's answer (PM never resumes sessions itself). */
export function resumeCommand(
	sessionId: string,
	row: Pick<ResolvedRow, "title" | "resolution">,
): string {
	const answer = row.resolution?.answer;
	const note = row.resolution?.note;
	const told =
		answer === undefined ? `The user resolved: ${row.title}` : `The user answered: ${answer}`;
	const message = note === undefined ? told : `${told} (Note from the user: ${note})`;
	return `claude --resume ${shellQuote(sessionId)} ${shellQuote(message)}`;
}

/**
 * Who got the resolution, as the delivery line names it: PM's `to` when it is a session's name, else the
 * row's group (PM may record an address such as `uds:/tmp/cc-socks/85339.sock`, or nothing).
 */
function recipient(to: string | undefined, row: Pick<ResolvedRow, "groupTitle">): string {
	return to !== undefined && /^[^/\\:]+$/u.test(to) ? to : row.groupTitle;
}

export type DeliveryLine =
	| { kind: "delivered"; to: string; at: string }
	| { kind: "pending" }
	| { kind: "sessionEnded"; command: string | null };

/**
 * How the resolution reached the session: delivered (to whom and when), waiting for PM, or not at all because
 * the session ended (with a command to resume it, when the group is a session). Other states show no line.
 */
export function deliveryLine(row: ResolvedRow): DeliveryLine | null {
	const resolution = row.resolution;
	if (!resolution) return null;
	if (resolution.delivered)
		return {
			kind: "delivered",
			to: recipient(resolution.delivered.to, row),
			at: resolution.delivered.at,
		};
	if (resolution.deliveryState === "pending") return { kind: "pending" };
	if (resolution.deliveryState === "session_ended")
		return {
			kind: "sessionEnded",
			command: row.sessionId === undefined ? null : resumeCommand(row.sessionId, row),
		};
	return null;
}

/** The schema a newer or older `todos.json` declares, as the schema message shows it. */
export function schemaText(schema: unknown): string {
	if (typeof schema === "number" || typeof schema === "string") return String(schema);
	return JSON.stringify(schema) ?? "?";
}

/** How old the daemon's heartbeat is now: its age when the list came, plus the time since. */
export function heartbeatAge(
	shown: Extract<Shown, { kind: "ok" }>,
	answeredAt: number | null,
): number | null {
	if (shown.daemon.ageMs === null) return null;
	return shown.daemon.ageMs + Math.max(0, (answeredAt ?? shown.receivedAt) - shown.receivedAt);
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
	["day", 86_400_000],
	["hour", 3_600_000],
	["minute", 60_000],
	["second", 1000],
];

/** "5 minutes ago", in the UI's locale. */
export function formatAgo(locale: string, ms: number): string {
	const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	for (const [unit, size] of UNITS) {
		if (ms >= size || unit === "second") return format.format(-Math.floor(ms / size), unit);
	}
	return format.format(0, "second");
}

/** A time of day, with the date when it isn't the day of `now`. */
export function formatTime(locale: string, iso: string, now: number | null): string {
	const time = Date.parse(iso);
	if (Number.isNaN(time)) return iso;
	const date = new Date(time);
	const sameDay = now !== null && new Date(now).toDateString() === date.toDateString();
	return new Intl.DateTimeFormat(
		locale,
		sameDay
			? { hour: "numeric", minute: "2-digit" }
			: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
	).format(date);
}
