import { describe, expect, test } from "bun:test";
import type { PersistedClaudeTab } from "../persistence";
import {
	type ClaudeRelaunchDeps,
	INTERRUPTED_MESSAGE,
	planClaudeRelaunch,
	shellQuote,
} from "./claudeRelaunch";
import type { ClaudeSession } from "./claudeSessions";

const ID = "11111111-1111-4111-8111-111111111111";
const tab: PersistedClaudeTab = { sessionId: ID, cwd: "/Users/me/demo", status: "idle" };

function held(overrides: Partial<ClaudeSession> = {}): ClaudeSession {
	return {
		pid: 50,
		sessionId: ID,
		cwd: "/Users/me/demo",
		startedAt: 1,
		status: "idle",
		...overrides,
	};
}

function deps(overrides: Partial<ClaudeRelaunchDeps> = {}): ClaudeRelaunchDeps {
	let clock = 0;
	return {
		sessions: async () => [],
		pmLeadRunning: async () => false,
		tmuxSessionExists: async () => true,
		transcript: async () => "/t.jsonl",
		permissionMode: async () => "bypassPermissions",
		now: () => clock,
		sleep: async (ms) => {
			clock += ms;
		},
		...overrides,
	};
}

function command(text: string) {
	return { kind: "type" as const, command: text };
}

describe("planClaudeRelaunch", () => {
	test("an idle session comes back and waits", async () => {
		expect(await planClaudeRelaunch(tab, deps())).toEqual(
			command(`claude --resume ${ID} --dangerously-skip-permissions`),
		);
	});

	test("a session cut off mid-work, on a question or on a background command is told so", async () => {
		for (const status of ["busy", "waiting", "shell"]) {
			expect(await planClaudeRelaunch({ ...tab, status }, deps())).toEqual(
				command(
					`claude --resume ${ID} --dangerously-skip-permissions ${shellQuote(INTERRUPTED_MESSAGE)}`,
				),
			);
		}
	});

	test("plan mode survives: the skip flag alone would drop the plan gate", async () => {
		const planning = deps({ permissionMode: async () => "plan" });
		expect(await planClaudeRelaunch(tab, planning)).toEqual(
			command(`claude --resume ${ID} --permission-mode plan --allow-dangerously-skip-permissions`),
		);
	});

	test("any mode but plan returns with permissions skipped, as the owner chose", async () => {
		for (const mode of ["default", "acceptEdits", "bypassPermissions", null]) {
			expect(await planClaudeRelaunch(tab, deps({ permissionMode: async () => mode }))).toEqual(
				command(`claude --resume ${ID} --dangerously-skip-permissions`),
			);
		}
	});

	test("every line fits under the 1024 bytes macOS takes before a line editor is up", async () => {
		const plan = await planClaudeRelaunch(
			{ ...tab, status: "busy" },
			deps({ permissionMode: async () => "plan" }),
		);
		expect(plan.kind === "type" && Buffer.byteLength(plan.command)).toBeLessThan(1_000);
	});

	test("a hostile id never reaches the shell", async () => {
		const plan = await planClaudeRelaunch({ ...tab, sessionId: "x; rm -rf ~" }, deps());
		expect(plan.kind).toBe("skip");
	});

	test("no transcript means there is nothing to resume", async () => {
		expect((await planClaudeRelaunch(tab, deps({ transcript: async () => null }))).kind).toBe(
			"skip",
		);
	});

	test("a session open elsewhere is not started twice", async () => {
		expect((await planClaudeRelaunch(tab, deps({ sessions: async () => [held()] }))).kind).toBe(
			"skip",
		);
	});

	test("an old process that is still exiting is waited for", async () => {
		let asked = 0;
		const sessions = async () => {
			asked += 1;
			return asked < 4 ? [held()] : [];
		};
		expect((await planClaudeRelaunch(tab, deps({ sessions }))).kind).toBe("type");
	});

	test("a tmux tab reattaches while a session is still inside, whatever its id is now", async () => {
		const inTmux = { ...tab, status: "busy", tmuxSession: "it's 0" };
		const sessions = async () => [
			held({ sessionId: "22222222-2222-4222-8222-222222222222", tmuxSession: "it's 0" }),
		];
		expect(await planClaudeRelaunch(inTmux, deps({ sessions }))).toEqual(
			command(`tmux attach-session -t '=it'\\''s 0'`),
		);
		expect(await planClaudeRelaunch(inTmux, deps())).toMatchObject({
			command: expect.stringContaining(`claude --resume ${ID}`),
		});
	});

	test("PM reattaches, restarts through its launcher, and never runs twice", async () => {
		const pm: PersistedClaudeTab = { ...tab, status: "shell", tmuxSession: "0", pmLead: true };
		const betweenGenerations = deps({ pmLeadRunning: async () => true });
		expect(await planClaudeRelaunch(pm, betweenGenerations)).toEqual(
			command("tmux attach-session -t '=0'"),
		);
		expect(await planClaudeRelaunch(pm, deps())).toEqual(command("pm lead --resume"));
		const elsewhere = deps({
			pmLeadRunning: async () => true,
			tmuxSessionExists: async () => false,
		});
		expect((await planClaudeRelaunch(pm, elsewhere)).kind).toBe("skip");
		const { tmuxSession: _, ...direct } = pm;
		expect((await planClaudeRelaunch(direct, betweenGenerations)).kind).toBe("skip");
	});
});

test("shellQuote leaves nothing for a shell to expand", () => {
	expect(shellQuote("a b")).toBe("'a b'");
	expect(shellQuote("$(x) `y` 'z'")).toBe("'$(x) `y` '\\''z'\\'''");
});
