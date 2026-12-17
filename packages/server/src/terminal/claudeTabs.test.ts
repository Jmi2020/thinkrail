import { describe, expect, test } from "bun:test";
import type { PersistedClaudeTab } from "../persistence";
import type { ClaudeRelaunch } from "./claudeRelaunch";
import type { ClaudeProbe } from "./claudeSessions";
import { type ClaudeTabHost, createClaudeTabTracker } from "./claudeTabs";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

function tab(overrides: Partial<PersistedClaudeTab> = {}): PersistedClaudeTab {
	return { sessionId: ID_A, cwd: "/Users/me/demo", status: "idle", name: "Alpha", ...overrides };
}

function harness(overrides: Partial<ClaudeTabHost> = {}) {
	const state = {
		now: 0,
		shells: new Map([
			["a", 10],
			["b", 20],
		]),
		seen: new Map<string, { pid: number; tab: PersistedClaudeTab; launcher?: number }>(),
		running: new Set<number>(),
		focusOn: new Set<string>(),
		probeFails: false,
		saved: {} as Record<string, PersistedClaudeTab>,
		saves: 0,
		renamed: [] as string[],
		opened: [] as string[],
		typed: [] as string[],
		failures: [] as unknown[],
	};
	const host: ClaudeTabHost = {
		shells: () => new Map(state.shells),
		focusReportingOn: (index) => state.focusOn.has(index),
		open: (index) => {
			state.opened.push(index);
		},
		renamed: (index) => {
			state.renamed.push(index);
		},
		save: (tabs) => {
			state.saves += 1;
			state.saved = Object.fromEntries(tabs);
		},
		probe: async (): Promise<ClaudeProbe | null> =>
			state.probeFails
				? null
				: { matched: new Map(state.seen), running: (pid) => state.running.has(pid) },
		plan: async (): Promise<ClaudeRelaunch> => ({ kind: "type", command: "go" }),
		isRunning: (pid) => state.running.has(pid),
		failed: (error) => {
			state.failures.push(error);
		},
		watch: () => () => {},
		now: () => state.now,
		sleep: async (ms) => {
			state.now += ms;
			await Bun.sleep(0);
		},
		...overrides,
	};
	const tracker = createClaudeTabTracker(host);
	const run = (index: string, pid: number, shown: PersistedClaudeTab) => {
		state.seen.set(index, { pid, tab: shown });
		state.running.add(pid);
	};
	const end = (index: string, how: "clean" | "killed") => {
		const pid = state.seen.get(index)?.pid;
		state.seen.delete(index);
		if (pid !== undefined) state.running.delete(pid);
		if (how === "killed") state.focusOn.add(index);
		else state.focusOn.delete(index);
	};
	const observeAt = async (now: number) => {
		state.now = now;
		await tracker.observe();
	};
	return { state, tracker, run, end, observeAt };
}

describe("following a session", () => {
	test("the tab takes the name, follows a rename and a new id, and saves only changes", async () => {
		const { state, tracker, run, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		expect(tracker.name("a")).toBe("Alpha");
		expect(state.renamed).toEqual(["a"]);
		await observeAt(2_000);
		expect(state.saves).toBe(1);
		run("a", 50, tab({ status: "busy" }));
		await observeAt(4_000);
		expect(state.saved.a?.status).toBe("busy");
		expect(state.renamed).toEqual(["a"]);
		run("a", 50, tab({ sessionId: ID_B, name: "Beta" }));
		await observeAt(6_000);
		expect(state.saved).toEqual({ a: tab({ sessionId: ID_B, name: "Beta" }) });
		expect(state.renamed).toEqual(["a", "a"]);
	});

	test("a failed probe changes nothing, however long it lasts", async () => {
		const { state, tracker, run, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		state.probeFails = true;
		state.seen.clear();
		await observeAt(60_000);
		expect(tracker.name("a")).toBe("Alpha");
	});

	test("a tab closed while a probe was running does not come back", async () => {
		const { state, tracker, run, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		const observing = tracker.observe();
		tracker.forget("a");
		state.shells.delete("a");
		await observing;
		expect(tracker.name("a")).toBeUndefined();
		expect(state.saved).toEqual({});
	});
});

describe("closed by the user", () => {
	test("an exited session is forgotten a second later, not before", async () => {
		const { state, tracker, run, end, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		end("a", "clean");
		await observeAt(2_000);
		await observeAt(2_900);
		expect(state.saved).toEqual({ a: tab() });
		await observeAt(3_000);
		expect(state.saved).toEqual({});
		expect(tracker.name("a")).toBeUndefined();
		expect(state.renamed).toEqual(["a", "a"]);
	});

	test("a session seen again in time is kept", async () => {
		const { state, run, end, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		end("a", "clean");
		await observeAt(2_000);
		run("a", 51, tab());
		await observeAt(2_500);
		await observeAt(20_000);
		expect(state.saved).toEqual({ a: tab() });
	});

	describe("PM, which `pm lead` replaces on a refresh", () => {
		const pm = tab({ name: "pm", pmLead: true, tmuxSession: "0" });
		const LAUNCHER = 40;
		async function refreshing() {
			const all = harness();
			all.state.seen.set("a", { pid: 50, tab: pm, launcher: LAUNCHER });
			all.state.running.add(50).add(LAUNCHER);
			await all.observeAt(0);
			all.end("a", "clean");
			await all.observeAt(2_000);
			return all;
		}

		test("keeps its tab while `pm lead` still runs", async () => {
			const { state, observeAt } = await refreshing();
			await observeAt(20_000);
			expect(state.saved).toEqual({ a: pm });
			state.seen.set("a", { pid: 60, tab: { ...pm, sessionId: ID_B }, launcher: LAUNCHER });
			await observeAt(22_000);
			expect(state.saved.a?.sessionId).toBe(ID_B);
		});

		test("keeps its tab when ThinkRail quits in the middle of one", async () => {
			const { state, tracker } = await refreshing();
			state.now = 12_000;
			tracker.settle();
			expect(state.saved).toEqual({ a: pm });
		});

		test("is closed like any session once `pm lead` ended too, also right before a quit", async () => {
			const observed = await refreshing();
			observed.state.running.delete(LAUNCHER);
			await observed.observeAt(3_000);
			expect(observed.state.saved).toEqual({});
			const quit = await refreshing();
			quit.state.running.delete(LAUNCHER);
			quit.state.now = 3_000;
			quit.tracker.settle();
			expect(quit.state.saved).toEqual({});
		});

		test("is let go when the tab left it running elsewhere, such as a detached tmux", async () => {
			const { state, observeAt } = await refreshing();
			await observeAt(32_000);
			expect(state.saved).toEqual({});
		});
	});

	test("exit, then quitting ThinkRail: closed, unless both happen within a second", async () => {
		for (const [quitAt, kept] of [
			[3_000, false],
			[2_900, true],
		] as const) {
			const { state, tracker, run, end, observeAt } = harness();
			run("a", 50, tab());
			await observeAt(0);
			end("a", "clean");
			await observeAt(2_000);
			state.now = quitAt;
			tracker.settle();
			expect(Object.keys(state.saved)).toEqual(kept ? ["a"] : []);
		}
	});

	test("closing the tab forgets it at once, also while ThinkRail is shutting down", async () => {
		const { state, tracker, run, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		tracker.settle();
		tracker.forget("a");
		expect(state.saved).toEqual({});
	});
});

describe("not closed by the user", () => {
	test("nothing that ends after settling is forgotten", async () => {
		const { state, tracker, run, end, observeAt } = harness();
		run("a", 50, tab({ status: "busy" }));
		await observeAt(0);
		tracker.settle();
		end("a", "clean");
		await observeAt(1_000);
		await observeAt(60_000);
		expect(state.saved).toEqual({ a: tab({ status: "busy" }) });
	});

	test("a probe already running when ThinkRail settles is discarded", async () => {
		const { state, tracker, run, end, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		end("a", "clean");
		await observeAt(1_000);
		state.now = 60_000;
		const observing = tracker.observe();
		state.now = 1_500;
		tracker.settle();
		state.now = 60_000;
		await observing;
		expect(state.saved).toEqual({ a: tab() });
	});

	test("a killed session is kept for the next run, and not restarted in this one", async () => {
		const { state, tracker, run, end, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		end("a", "killed");
		await observeAt(2_000);
		await observeAt(8_000);
		await observeAt(60_000);
		expect(state.saved).toEqual({ a: tab() });
		expect(tracker.returning("a")).toBeUndefined();
		tracker.settle();
		expect(state.saved).toEqual({ a: tab() });
	});

	test("focus reporting still on while the process exits is not a kill", async () => {
		const { state, run, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		state.seen.delete("a");
		state.focusOn.add("a");
		await observeAt(2_000);
		state.running.delete(50);
		await observeAt(8_000);
		expect(state.saved).toEqual({});
	});

	test("a program that turns focus reporting on after an exit is not a kill", async () => {
		const { state, run, end, observeAt } = harness();
		run("a", 50, tab());
		await observeAt(0);
		end("a", "clean");
		await observeAt(2_000);
		state.focusOn.add("a");
		await observeAt(8_000);
		expect(state.saved).toEqual({});
	});

	test("tmux keeps its own focus reporting, so a session inside it is never read as killed", async () => {
		const { state, run, end, observeAt } = harness();
		run("a", 50, tab({ tmuxSession: "0" }));
		await observeAt(0);
		end("a", "killed");
		await observeAt(2_000);
		await observeAt(8_000);
		expect(state.saved).toEqual({});
	});
});

describe("returning", () => {
	const shell = (typed: string[]) => ({
		ready: Promise.resolve(),
		type: (command: string) => {
			typed.push(command);
		},
	});

	test("a remembered session keeps its name, is typed once, and then is simply followed", async () => {
		const { state, tracker, run, observeAt } = harness();
		tracker.restore("a", tab());
		expect(tracker.name("a")).toBe("Alpha");
		expect(tracker.returning("a")).toEqual(tab());
		await observeAt(60_000);
		expect(tracker.name("a")).toBe("Alpha");
		await tracker.relaunch("a", shell(state.typed));
		await tracker.relaunch("a", shell(state.typed));
		expect(state.typed).toEqual(["go"]);
		expect(tracker.returning("a")).toBeUndefined();
		run("a", 50, tab({ status: "busy" }));
		await observeAt(61_000);
		expect(state.saved.a?.status).toBe("busy");
	});

	test("nothing is typed before the shell is ready, after the tab closed, or after settling", async () => {
		for (const stop of ["none", "forget", "settle"] as const) {
			const { state, tracker } = harness();
			tracker.restore("a", tab());
			let ready = () => {};
			const waiting = new Promise<void>((resolve) => {
				ready = resolve;
			});
			const relaunching = tracker.relaunch("a", { ...shell(state.typed), ready: waiting });
			await Bun.sleep(1);
			expect(state.typed).toEqual([]);
			if (stop === "forget") tracker.forget("a");
			if (stop === "settle") tracker.settle();
			ready();
			await relaunching;
			expect(state.typed).toEqual(stop === "none" ? ["go"] : []);
		}
	});

	test("a session that should not start is forgotten", async () => {
		const { state, tracker } = harness({ plan: async () => ({ kind: "skip", reason: "no" }) });
		tracker.restore("a", tab());
		await tracker.relaunch("a", shell(state.typed));
		expect(state.typed).toEqual([]);
		expect(tracker.name("a")).toBeUndefined();
		expect(state.saved).toEqual({});
	});

	test("one session gets one tab: duplicates are dropped, and opening it by hand elsewhere settles it", async () => {
		const { state, tracker, run, observeAt } = harness();
		tracker.restore("a", tab());
		tracker.restore("b", tab());
		expect(tracker.name("b")).toBeUndefined();
		run("b", 50, tab());
		await observeAt(0);
		expect(state.saved).toEqual({ b: tab() });
	});

	test("tabs open one at a time: the next when the last is seen, or after twenty seconds", async () => {
		const openedAt: Array<[string, number]> = [];
		let see = (_index: string) => {};
		const { state, tracker, run } = harness({
			open: (index) => {
				openedAt.push([index, state.now]);
				see(index);
			},
		});
		see = (index) => {
			if (index === "a") run("a", 50, tab());
		};
		tracker.restore("a", tab());
		tracker.restore("b", tab({ sessionId: ID_B }));
		tracker.restore("c", tab({ sessionId: "33333333-3333-4333-8333-333333333333" }));
		tracker.start();
		for (let turn = 0; turn < 2_000 && openedAt.length < 3; turn += 1) await Bun.sleep(0);
		tracker.settle();
		const [a, b, c] = openedAt;
		expect([a?.[0], b?.[0], c?.[0]]).toEqual(["a", "b", "c"]);
		expect((b?.[1] ?? 0) - (a?.[1] ?? 0)).toBeLessThan(10_000);
		expect((c?.[1] ?? 0) - (b?.[1] ?? 0)).toBeGreaterThanOrEqual(20_000);
	});

	test("a failing check is reported, and neither it nor a failing relaunch stops the tracking", async () => {
		let fail = true;
		const { state, tracker, run } = harness({
			probe: async () => {
				if (fail) throw new Error("ps went away");
				return { matched: new Map(state.seen), running: (pid) => state.running.has(pid) };
			},
			plan: async () => {
				throw new Error("EIO");
			},
		});
		tracker.restore("b", tab({ sessionId: ID_B, name: "Beta" }));
		tracker.start();
		await tracker.observe();
		await tracker.relaunch("b", shell(state.typed));
		expect(state.failures.length).toBeGreaterThanOrEqual(2);
		expect(state.typed).toEqual([]);
		expect(tracker.name("b")).toBe("Beta");
		fail = false;
		run("a", 50, tab());
		for (let turn = 0; turn < 500 && !tracker.name("a"); turn += 1) await Bun.sleep(0);
		tracker.settle();
		expect(tracker.name("a")).toBe("Alpha");
	});

	test("only one tab brings PM back", () => {
		const { tracker } = harness();
		tracker.restore("a", tab({ pmLead: true }));
		tracker.restore("b", tab({ sessionId: ID_B, pmLead: true }));
		expect(tracker.name("b")).toBeUndefined();
	});

	test("a tab that cannot open does not hold up the rest", async () => {
		const opened: string[] = [];
		const { tracker } = harness({
			open: (index) => {
				if (index === "a") throw new Error("Unknown workspace");
				opened.push(index);
			},
		});
		tracker.restore("a", tab());
		tracker.restore("b", tab({ sessionId: ID_B }));
		tracker.start();
		for (let turn = 0; turn < 500 && opened.length < 1; turn += 1) await Bun.sleep(0);
		tracker.settle();
		expect(opened).toEqual(["b"]);
		expect(tracker.name("a")).toBe("Alpha");
	});
});
