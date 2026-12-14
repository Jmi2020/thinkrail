import { describe, expect, test } from "bun:test";
import { TooltipProvider } from "@thinkrail/ui/tooltip";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PM_API_VERSION, type ScopedView } from "../api";
import { DAEMON_START, PM_INSTALL } from "./copy";
import { fakeHost, group, item, resolved, scoped, shownOk, snapshotOf } from "./fixtures.test";
import type { PendingMap } from "./pending";
import type { PollSnapshot } from "./poller";
import TodosPanel from "./TodosPanel";
import { type TodosActions, TodosView } from "./TodosView";
import { DEFAULT_VIEW, type TodosViewState } from "./viewState";

const noop = () => {};
const ACTIONS: TodosActions = {
	scope: noop,
	filter: noop,
	resolvedOpen: noop,
	retry: noop,
	resolve: noop,
};

const html = (node: ReactNode) => renderToStaticMarkup(<TooltipProvider>{node}</TooltipProvider>);

/** The text a reader sees: tags dropped, entities decoded, whitespace collapsed. */
function text(markup: string): string {
	return markup
		.replace(/<[^>]+>/g, " ")
		.replace(/&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/\s+/g, " ")
		.trim();
}

function view(
	snapshot: PollSnapshot,
	options: { versionOk?: boolean; view?: Partial<TodosViewState>; pending?: PendingMap } = {},
): string {
	return html(
		<TodosView
			versionOk={options.versionOk ?? true}
			snapshot={snapshot}
			view={{ ...DEFAULT_VIEW, ...options.view }}
			pending={options.pending ?? {}}
			actions={ACTIONS}
		/>,
	);
}

const list = (scopedView: ScopedView) => snapshotOf(shownOk(scopedView));

/** The rendered card (its `<article>`) with this title. */
function card(markup: string, title: string): string {
	const cards = markup.split("<article").slice(1);
	const found = cards.find(
		(part) => part.includes('data-testid="pm-card"') && part.includes(title),
	);
	if (!found) throw new Error(`no card ${title}`);
	return `<article${found.slice(0, found.indexOf("</article>"))}`;
}

/** The text of each resolved row. */
function resolvedRows(markup: string): string[] {
	return markup
		.split('data-testid="pm-resolved-row"')
		.slice(1)
		.map((part) => text(part.slice(part.indexOf(">") + 1, part.indexOf("</li>"))));
}

/** The labels of the enabled and disabled buttons in some markup. */
function buttons(markup: string): { label: string; disabled: boolean }[] {
	return [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
		label: text(m[2] ?? "") || (/aria-label="([^"]*)"/.exec(m[1] ?? "")?.[1] ?? ""),
		disabled: /\sdisabled=""/.test(m[1] ?? ""),
	}));
}

describe("the panel's states", () => {
	test("the default export renders loading until the first answer, or asks to update ThinkRail", () => {
		expect(html(<TodosPanel host={fakeHost()} params={{}} />)).toContain(
			'data-testid="pm-loading"',
		);
		expect(
			text(
				html(<TodosPanel host={fakeHost({ hostApiVersion: PM_API_VERSION + 1 })} params={{}} />),
			),
		).toBe("Update ThinkRail to use this panel.");
	});

	test("loading, switched off, older host, failed", () => {
		expect(view(snapshotOf(null))).toContain('aria-label="Loading your to-dos…"');
		expect(text(view(snapshotOf(null), { versionOk: false }))).toBe(
			"Update ThinkRail to use this panel.",
		);
		expect(text(view(snapshotOf(null, { problem: "updateHost" })))).toBe(
			"Update ThinkRail to use this panel.",
		);
		expect(text(view(snapshotOf(shownOk(scoped([])), { problem: "disabled" })))).toBe(
			"Your to-dos is turned off. Turn it on in Settings → Extensions & skills.",
		);
		expect(text(view(snapshotOf(null, { problem: "failed" })))).toBe(
			"Couldn't load your to-dos. Retry",
		);
	});

	test("a failed poll over a list keeps the list with Retry above it", () => {
		const markup = view(
			snapshotOf(shownOk(scoped([group("a", [item("q1")])])), { problem: "failed" }),
		);
		expect(markup).toContain('role="alert" data-testid="pm-failed"');
		expect(text(markup)).toContain("Couldn't load your to-dos. Retry");
		expect(markup).toContain('data-testid="pm-card"');
	});

	test("no file yet, an unreadable file, another schema", () => {
		const missing = text(
			view(snapshotOf({ kind: "missing", todosPath: "/home/u/.local/state/pm/todos.json" })),
		);
		expect(missing).toContain("No to-dos from PM yet");
		expect(missing).toContain(`Start PM with: Command ${PM_INSTALL}`);
		expect(missing).toContain("PM writes them to /home/u/.local/state/pm/todos.json");
		expect(
			text(view(snapshotOf({ kind: "unreadable", todosPath: "/t/todos.json", error: "EACCES" }))),
		).toBe("Couldn't read PM's to-do file. /t/todos.json");
		expect(text(view(snapshotOf({ kind: "schema", schema: 2 })))).toBe(
			"The file says schema 2, this panel reads schema 1. Update whichever is older.",
		);
	});

	test("empty: in this project with Show all sessions, overall, and under a filter", () => {
		expect(text(view(list(scoped([]))))).toContain(
			"Nothing needs you in this project. Show all sessions",
		);
		const overall = text(view(list(scoped([], { effective: "all", inPmProject: true }))));
		expect(overall).toContain("Nothing needs you right now.");
		expect(overall).not.toContain("Show all sessions");
		const infosOnly = list(scoped([group("a", [item("q1")])]));
		expect(text(view(infosOnly, { view: { filter: "infos" } }))).toContain(
			"Nothing here with this filter.",
		);
	});

	test("the toolbar marks the scope shown and counts what needs doing and knowing", () => {
		const markup = view(
			list(
				scoped([group("a", [item("q1"), item("i1", { kind: "info", category: "finding" })])], {
					effective: "all",
					inPmProject: true,
				}),
			),
			{ view: { filter: "actions" } },
		);
		expect(markup).toMatch(/data-testid="pm-scope-all" data-active="true"/);
		expect(markup).toMatch(/data-testid="pm-scope-project" data-active="false"/);
		expect(markup).toMatch(
			/data-testid="pm-filter-actions" data-active="true"[^>]*>Need to do · 1</,
		);
		expect(markup).toContain(">Need to know · 1<");
		expect(markup).not.toContain("i1");
	});

	test("the daemon banner shows the start command and how old the last heartbeat is", () => {
		const down = { alive: false, ageMs: 4 * 60_000, machine: "m", pid: 1 };
		const shown = shownOk(scoped([]), down);
		const markup = view(snapshotOf(shown, { answeredAt: 1_000_000 + 60_000 }));
		const banner = text(markup.slice(markup.indexOf('data-testid="pm-daemon-down"')));
		expect(banner).toContain(
			`The PM daemon isn't running, so this list may be out of date. Start it with: Command ${DAEMON_START}`,
		);
		expect(banner).toContain("Last heartbeat 5 minutes ago.");
		expect(text(view(snapshotOf(shownOk(scoped([]), { ...down, ageMs: null }))))).toContain(
			"No heartbeat recorded yet.",
		);
		expect(view(list(scoped([])))).not.toContain("pm-daemon-down");
	});
});

describe("groups and cards", () => {
	test("a group's header names the session and its state, toned by state", () => {
		const markup = view(
			list(
				scoped(
					[
						group("a", [item("q1")], { title: "m · fix-699", state: "waiting_question" }),
						group("b", [item("q2")], { title: "m · build", state: "working" }),
						group("c", [item("q3")], { title: "m · tidy", state: "hibernating" }),
						group("d", [item("q4")], {
							title: "No project",
							session: "m · cli",
							state: "idle",
							noProject: true,
						}),
					],
					{ effective: "all" },
				),
			),
		);
		const states = [...markup.matchAll(/data-testid="pm-state" data-tone="(\w+)"[^>]*>([^<]*)</g)];
		expect(states.map((m) => [m[1], m[2]])).toEqual([
			["warning", "Waiting for an answer"],
			["info", "Working"],
			["neutral", "hibernating"],
			["neutral", "Idle"],
		]);
		expect(text(markup)).toContain("No project m · cli Idle");
		expect(text(markup)).toContain("m · fix-699 Waiting for an answer");
	});

	test("a question: options, Go with the assumption, an answer box, Done and Dismiss", () => {
		const question = item("q1", {
			title: "Use the 2026-11 calibration set?",
			why: "The 2026-12 set is missing two samples.",
			detail: "Line one\nLine two",
			options: ["yes", "no"],
			assumed: "yes",
			askedCount: 2,
			priority: "urgent",
			notes: [{ text: "Session B found the 2026-12 set incomplete.", by: "pm", at: "t" }],
			command: { text: "ls /registry", runOn: "toughbook" },
		});
		const markup = card(view(list(scoped([group("a", [question])]))), "calibration");
		const seen = text(markup);
		expect(seen).toContain("Question Urgent Asked 2×");
		expect(seen).toContain("The 2026-12 set is missing two samples.");
		expect(markup).toContain("whitespace-pre-wrap");
		expect(markup).toContain("Line one\nLine two");
		expect(seen).toContain("Assuming: yes");
		expect(seen).toContain("Notes from PM Session B found the 2026-12 set incomplete.");
		expect(seen).toContain("Command Run on toughbook");
		expect(seen).toContain("ls /registry");
		expect(markup).toContain("border-feedback-error");
		expect(buttons(markup)).toEqual([
			{ label: "Copy the command", disabled: false },
			{ label: "yes", disabled: false },
			{ label: "no", disabled: false },
			{ label: "Go with yes", disabled: false },
			{ label: "Send answer", disabled: true },
			{ label: "Done", disabled: false },
			{ label: "Dismiss", disabled: false },
		]);
		expect(markup).toContain('placeholder="Type your answer"');
	});

	test("a question asked once without an assumption shows neither line", () => {
		const markup = card(
			view(list(scoped([group("a", [item("q1", { title: "Pick?" })])]))),
			"Pick?",
		);
		expect(text(markup)).not.toContain("Asked");
		expect(text(markup)).not.toContain("Assuming");
		expect(text(markup)).not.toContain("Go with");
	});

	test("a permission prompt: the hint and Dismiss only", () => {
		const permission = item("p1", { title: "Allow Bash: rm -rf build?", category: "permission" });
		const markup = card(view(list(scoped([group("a", [permission])]))), "Allow Bash");
		expect(text(markup)).toContain(
			"Approve it in that session's terminal. This clears by itself once the session moves on.",
		);
		expect(buttons(markup).map((b) => b.label)).toEqual(["Dismiss"]);
		expect(markup).not.toContain("<textarea");
	});

	test("another action: a note box, Done and Dismiss; low priority says so", () => {
		const sudo = item("s1", {
			title: "Restart nxserver",
			category: "sudo",
			priority: "low",
			command: { text: "sudo systemctl restart nxserver" },
		});
		const markup = card(view(list(scoped([group("a", [sudo])]))), "Restart nxserver");
		expect(text(markup)).toContain("Sudo Low priority");
		expect(text(markup)).not.toContain("Run on");
		expect(markup).toContain('placeholder="Add a note for the session (optional)"');
		expect(buttons(markup).map((b) => b.label)).toEqual(["Copy the command", "Done", "Dismiss"]);
		expect(markup).not.toContain("border-feedback-error");
	});

	test("an info: a note box, Acknowledge and Dismiss", () => {
		const info = item("i1", { title: "Disk is 91% full", kind: "info", category: "finding" });
		const markup = card(view(list(scoped([group("a", [info])]))), "Disk is 91% full");
		expect(text(markup)).toContain("Finding");
		expect(markup).toContain("<textarea");
		expect(buttons(markup).map((b) => b.label)).toEqual(["Acknowledge", "Dismiss"]);
	});

	test("after a click the card says Resolving… with its controls off; a failure says why and re-enables", () => {
		const question = item("q1", { title: "Merge?", options: ["merge"] });
		const scopedView = scoped([group("a", [question])]);
		const sending = card(
			view(list(scopedView), {
				pending: { q1: { action: "answer", at: 0, phase: "sending", message: null } },
			}),
			"Merge?",
		);
		expect(text(sending)).toContain("Resolving…");
		expect(sending).toContain('aria-busy="true"');
		expect(buttons(sending).every((b) => b.disabled)).toBe(true);
		expect(sending).toMatch(/<textarea[^>]*disabled=""/);
		const failed = card(
			view(list(scopedView), {
				pending: { q1: { action: "answer", at: 0, phase: "failed", message: null } },
			}),
			"Merge?",
		);
		expect(text(failed)).toContain("Couldn't send this to PM. Try again.");
		expect(buttons(failed).find((b) => b.label === "merge")?.disabled).toBe(false);
		const refused = card(
			view(list(scopedView), {
				pending: {
					q1: {
						action: "answer",
						at: 0,
						phase: "failed",
						message: "PM doesn't list that to-do any more.",
					},
				},
			}),
			"Merge?",
		);
		expect(text(refused)).toContain("PM doesn't list that to-do any more.");
	});
});

describe("the Resolved section", () => {
	const at = "2026-12-13T20:05:00Z";
	const rows = [
		resolved("r1", {
			title: "Merge the seed catalog?",
			groupTitle: "m · seeds",
			resolution: {
				action: "answer",
				answer: "merge",
				note: "Squash it.",
				by: "user:panel",
				at,
				delivered: { via: "pm", to: "fix-699", at },
				deliveryState: "delivered",
			},
		}),
		resolved("r2", {
			title: "Run the migration?",
			status: "answered",
			resolution: {
				action: "answer",
				answer: "later",
				by: "user:panel",
				at,
				deliveryState: "pending",
			},
		}),
		resolved("r3", {
			title: "Which bucket?",
			sessionId: "b0b0b0b0",
			resolution: {
				action: "answer",
				answer: `the "eu" one`,
				by: "user:panel",
				at,
				deliveryState: "session_ended",
			},
		}),
		resolved("r4", {
			title: "Disk full",
			status: "auto_resolved",
			resolution: { action: "done", by: "daemon", at },
		}),
		resolved("r5", { title: "Old one", status: "superseded" }),
		resolved("r6", { title: "Never mind", status: "withdrawn" }),
		resolved("r7", { title: "Spam", status: "dismissed" }),
		resolved("r8", { title: "Stale", status: "expired" }),
		resolved("r9", {
			title: "Shipped",
			status: "done",
			resolution: { action: "done", by: "u", at, delivered: { via: "waiter", at } },
		}),
	];
	const withRows = list(scoped([], { effective: "all", resolved: rows }));

	test("collapsed, it shows only its count", () => {
		const markup = view(withRows);
		expect(text(markup)).toContain("Resolved · 9");
		expect(markup).toContain('aria-expanded="false"');
		expect(markup).not.toContain("pm-resolved-row");
	});

	test("open, each row has its status, group, answer, note, delivery line and Reopen", () => {
		const markup = view(withRows, { view: { resolvedOpen: true } });
		const rowsSeen = resolvedRows(markup);
		expect(rowsSeen[0]).toMatch(
			/^Merge the seed catalog\? Answered · m · seeds Reopen Answer: merge Note: Squash it\. Delivered to fix-699 at \S.*$/,
		);
		expect(rowsSeen[1]).toContain("Answer: later Answered, waiting for PM to deliver");
		expect(rowsSeen[2]).toContain("Session ended, answer not delivered");
		expect(rowsSeen[2]).toContain(
			`Resume the session with claude --resume 'b0b0b0b0' 'The user answered: the "eu" one'`,
		);
		expect(rowsSeen[3]).toBe("Disk full Cleared by itself · m · s1 Reopen");
		expect(rowsSeen.slice(4, 8).map((row) => row.split(" · ")[0])).toEqual([
			"Old one Replaced by a newer one",
			"Never mind Withdrawn",
			"Spam Dismissed",
			"Stale Expired",
		]);
		expect(rowsSeen[8]).toMatch(/Reopen Delivered to m · s1 at \S.*$/);
	});

	test("a reopen on its way says Reopening… and turns Reopen off", () => {
		const markup = view(withRows, {
			view: { resolvedOpen: true },
			pending: { r1: { action: "reopen", at: 0, phase: "sent", message: null } },
		});
		const row = markup.split('data-testid="pm-resolved-row"')[1] ?? "";
		expect(text(row)).toContain("Reopening…");
		expect(buttons(row).find((b) => b.label === "Reopen")?.disabled).toBe(true);
	});
});
