import { describe, expect, test } from "bun:test";
import { group, item, resolved, scoped } from "./fixtures.test";
import {
	cardType,
	deliveryLine,
	filterGroups,
	formatAgo,
	formatTime,
	heartbeatAge,
	resumeCommand,
	schemaText,
	shellQuote,
	stateTone,
} from "./model";
import { afterResolve, nextExpiry, PENDING_MS, type PendingMap, settlePending } from "./pending";
import { chooseScope, DEFAULT_VIEW, readViewState } from "./viewState";

describe("the list model", () => {
	test("the filter keeps actions or infos and drops groups left empty", () => {
		const a = group("a", [item("act"), item("inf", { kind: "info", category: "finding" })]);
		const b = group("b", [item("inf2", { kind: "info", category: "finished" })]);
		expect(filterGroups([a, b], "all")).toEqual([a, b]);
		expect(filterGroups([a, b], "actions").map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
			["a", ["act"]],
		]);
		expect(filterGroups([a, b], "infos").map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
			["a", ["inf"]],
			["b", ["inf2"]],
		]);
	});

	test("state badges: waiting and blocked amber, working and starting blue, the rest grey", () => {
		expect(
			[
				"waiting_permission",
				"waiting_question",
				"waiting_peer_approval",
				"blocked",
				"working",
				"starting",
				"idle",
				"done",
				"gone",
				"unknown",
				"hibernating",
			].map(stateTone),
		).toEqual([
			"warning",
			"warning",
			"warning",
			"warning",
			"info",
			"info",
			"neutral",
			"neutral",
			"neutral",
			"neutral",
			"neutral",
		]);
	});

	test("controls by kind and category", () => {
		expect(cardType(item("q"))).toBe("question");
		expect(cardType(item("p", { category: "permission" }))).toBe("permission");
		expect(cardType(item("s", { category: "sudo" }))).toBe("action");
		expect(cardType(item("o", { category: "other" }))).toBe("action");
		expect(cardType(item("i", { kind: "info", category: "alert" }))).toBe("info");
	});

	test("the resume command quotes the answer for a POSIX shell", () => {
		expect(shellQuote("plain")).toBe("'plain'");
		expect(shellQuote("it's")).toBe(`'it'\\''s'`);
		const answer = `say "hi" $(rm -rf ~) \`id\` it's`;
		const command = resumeCommand("abc-123", {
			title: "Q?",
			resolution: { action: "answer", answer, by: "u", at: "t" },
		});
		expect(command).toBe(
			`claude --resume 'abc-123' 'The user answered: say "hi" $(rm -rf ~) \`id\` it'\\''s'`,
		);
		expect(
			resumeCommand("s", {
				title: "Restart nxserver",
				resolution: { action: "done", note: "ran it", by: "u", at: "t" },
			}),
		).toBe(
			`claude --resume 's' 'The user resolved: Restart nxserver (Note from the user: ran it)'`,
		);
	});

	test("the delivery line: delivered (to a name, else the group) first, then waiting for PM, then session ended; else none", () => {
		const at = "2026-12-13T20:05:30Z";
		expect(
			deliveryLine(
				resolved("a", {
					resolution: {
						action: "answer",
						answer: "yes",
						by: "user:panel",
						at,
						delivered: { via: "pm", to: "fix-699", at },
						deliveryState: "session_ended",
					},
				}),
			),
		).toEqual({ kind: "delivered", to: "fix-699", at });
		expect(
			deliveryLine(
				resolved("b", {
					resolution: { action: "done", by: "u", at, delivered: { via: "waiter", at } },
				}),
			),
		).toEqual({ kind: "delivered", to: "m · s1", at });
		// PM may record an address rather than a name: the line names the session's group instead.
		expect(
			deliveryLine(
				resolved("b2", {
					resolution: {
						action: "answer",
						by: "u",
						at,
						delivered: { via: "pm", to: "uds:/tmp/cc-socks/85339.sock", at },
					},
				}),
			),
		).toEqual({ kind: "delivered", to: "m · s1", at });
		expect(
			deliveryLine(
				resolved("c", {
					resolution: { action: "answer", answer: "y", by: "u", at, deliveryState: "pending" },
				}),
			),
		).toEqual({ kind: "pending" });
		expect(
			deliveryLine(
				resolved("d", {
					resolution: {
						action: "answer",
						answer: "y",
						by: "u",
						at,
						deliveryState: "session_ended",
					},
				}),
			),
		).toEqual({
			kind: "sessionEnded",
			command: "claude --resume 's1-session' 'The user answered: y'",
		});
		expect(
			deliveryLine(
				resolved("e", {
					sessionId: undefined,
					resolution: {
						action: "answer",
						answer: "y",
						by: "u",
						at,
						deliveryState: "session_ended",
					},
				}),
			),
		).toEqual({ kind: "sessionEnded", command: null });
		for (const deliveryState of ["waiter", "self", "pm", undefined]) {
			expect(
				deliveryLine(resolved("f", { resolution: { action: "done", by: "u", at, deliveryState } })),
			).toBeNull();
		}
		expect(deliveryLine(resolved("g", { resolution: undefined }))).toBeNull();
	});

	test("the heartbeat age grows with the time since the list came", () => {
		const daemon = { alive: false, ageMs: 60_000, machine: "m", pid: 1 };
		const shown = { kind: "ok", stamp: "s", daemon, view: scoped([]), receivedAt: 1000 } as const;
		expect(heartbeatAge(shown, 1000)).toBe(60_000);
		expect(heartbeatAge(shown, 31_000)).toBe(90_000);
		expect(heartbeatAge(shown, null)).toBe(60_000);
		expect(heartbeatAge({ ...shown, daemon: { ...daemon, ageMs: null } }, 5000)).toBeNull();
	});

	test("times read in the UI's locale", () => {
		expect(formatAgo("en", 5000)).toBe("5 seconds ago");
		expect(formatAgo("en", 90_000)).toBe("1 minute ago");
		expect(formatAgo("en", 3 * 3_600_000)).toBe("3 hours ago");
		expect(formatAgo("en", 2 * 86_400_000)).toBe("2 days ago");
		expect(formatAgo("en", 0)).toBe("now");
		const at = "2026-12-13T14:02:00";
		// The same day: the time alone; another day: with the date (ICU words the joint its own way).
		expect(formatTime("en", at, Date.parse("2026-12-13T18:00:00"))).toMatch(/^2:02\sPM$/u);
		const otherDay = formatTime("en", at, Date.parse("2026-12-15T18:00:00"));
		expect(otherDay).toMatch(/^Dec 13\b/u);
		expect(otherDay).toMatch(/2:02\sPM$/u);
		expect(formatTime("en", "not a time", null)).toBe("not a time");
	});

	test("the schema message shows what the file declares", () => {
		expect(schemaText(2)).toBe("2");
		expect(schemaText("v2")).toBe("v2");
		expect(schemaText(null)).toBe("null");
		expect(schemaText(undefined)).toBe("?");
	});
});

describe("pending clicks", () => {
	const view = scoped([group("a", [item("open1")])]);
	const mark = (
		action: "done" | "reopen",
		at = 0,
		phase: "sending" | "sent" | "failed" = "sent",
	) => ({
		action,
		at,
		phase,
		message: null,
	});

	test("a mark clears when the list reflects the click or after 30 s; failed marks stay", () => {
		const pending: PendingMap = {
			gone: mark("done"),
			open1: mark("done"),
			back: mark("reopen"),
			reopened: mark("reopen"),
			failed: mark("done", 0, "failed"),
		};
		const withReopened = scoped([group("a", [item("open1"), item("reopened")])]);
		expect(Object.keys(settlePending(pending, withReopened, 1000)).sort()).toEqual([
			"back",
			"failed",
			"open1",
		]);
		expect(Object.keys(settlePending(pending, null, PENDING_MS))).toEqual(["failed"]);
		const kept = { open1: mark("done", 1000) };
		expect(settlePending(kept, view, 2000)).toBe(kept);
	});

	test("the server's answer: ok marks it sent, a refusal keeps its message, a failure the panel's", () => {
		const pending: PendingMap = { q: mark("done", 5, "sending") };
		expect(afterResolve(pending, "q", { kind: "ok" }).q?.phase).toBe("sent");
		expect(afterResolve({}, "q", { kind: "ok" })).toEqual({});
		expect(afterResolve(pending, "q", { kind: "refused", message: "Gone." }).q).toEqual({
			action: "done",
			at: 5,
			phase: "failed",
			message: "Gone.",
		});
		expect(afterResolve(pending, "q", { kind: "failed" }).q?.message).toBeNull();
	});

	test("the next expiry is the earliest waiting mark's", () => {
		expect(nextExpiry({})).toBeNull();
		expect(nextExpiry({ a: mark("done", 100, "failed") })).toBeNull();
		expect(nextExpiry({ a: mark("done", 500), b: mark("done", 100, "sending") })).toBe(
			100 + PENDING_MS,
		);
	});
});

describe("the tab's view state", () => {
	test("reads field by field, falling back to the defaults", () => {
		expect(readViewState(undefined)).toEqual(DEFAULT_VIEW);
		expect(readViewState({ mode: "all", filter: "infos", resolvedOpen: true })).toEqual({
			mode: "all",
			filter: "infos",
			resolvedOpen: true,
		});
		expect(readViewState({ mode: "everything", filter: 3, resolvedOpen: "yes" })).toEqual(
			DEFAULT_VIEW,
		);
	});

	test("picking what auto would show saves auto", () => {
		expect(chooseScope("all", true)).toBe("auto");
		expect(chooseScope("project", true)).toBe("project");
		expect(chooseScope("project", false)).toBe("auto");
		expect(chooseScope("all", false)).toBe("all");
		expect(chooseScope("all", null)).toBe("all");
	});
});

describe("the resume command in a real shell", () => {
	// `claude` stands in as a shell function that prints each argument it gets, NUL-separated, so the test sees
	// exactly the words a user's shell would pass when they paste the command.
	const argsOf = (command: string): string[] => {
		const run = Bun.spawnSync(["/bin/sh", "-c", `claude() { printf '%s\\0' "$@"; }; ${command}`]);
		expect(run.exitCode).toBe(0);
		return run.stdout.toString().split("\0").slice(0, -1);
	};

	test("any answer reaches claude as one argument, unexpanded", () => {
		const nasty = [
			`it's "done"`,
			"$(touch /tmp/pm-pwned) and `id` and $HOME",
			"line one\nline two\n",
			"'; rm -rf ~; echo '",
			"\\ backslash \\' and !history",
			"x".repeat(4000),
		];
		for (const answer of nasty) {
			const command = resumeCommand("sess-1'$(id)", {
				title: "Q",
				resolution: { action: "answer", answer, by: "user:panel", at: "2026-12-13T20:00:00Z" },
			});
			expect(argsOf(command)).toEqual(["--resume", "sess-1'$(id)", `The user answered: ${answer}`]);
		}
	});
});
