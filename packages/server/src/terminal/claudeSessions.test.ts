import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "@thinkrail/shared/removeTree";
import {
	type ClaudeProbeDeps,
	type ClaudeSession,
	claudeConfigDir,
	findTranscript,
	lastPermissionMode,
	matchClaudeSessions,
	parseClaudeSession,
	parseTmuxClients,
	probeClaudeTabs,
	readClaudeSessions,
	watchClaudeSessions,
} from "./claudeSessions";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		pid: 50,
		sessionId: ID_A,
		cwd: "/Users/me/demo",
		startedAt: 1_000,
		kind: "interactive",
		entrypoint: "cli",
		name: "Fix the login test",
		status: "idle",
		...overrides,
	};
}

function session(overrides: Partial<ClaudeSession> = {}): ClaudeSession {
	return {
		pid: 50,
		sessionId: ID_A,
		cwd: "/Users/me/demo",
		startedAt: 1_000,
		status: "idle",
		...overrides,
	};
}

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "trpi-claude-sessions-"));
});
afterEach(() => removeTree(dir));

describe("parseClaudeSession", () => {
	test("keeps what a tab needs", () => {
		expect(parseClaudeSession(50, raw({ tmux: "work:@0.%0" }))).toEqual({
			pid: 50,
			sessionId: ID_A,
			cwd: "/Users/me/demo",
			startedAt: 1_000,
			status: "idle",
			name: "Fix the login test",
			tmuxSession: "work",
		});
	});

	test("ignores anything that is not an interactive CLI session with a usable id and folder", () => {
		expect(parseClaudeSession(50, raw({ entrypoint: "sdk-cli" }))).toBeNull();
		expect(parseClaudeSession(50, raw({ kind: "background" }))).toBeNull();
		expect(parseClaudeSession(50, raw({ sessionId: "$(touch /tmp/x)" }))).toBeNull();
		expect(parseClaudeSession(50, raw({ sessionId: `${ID_A}\n` }))).toBeNull();
		expect(parseClaudeSession(50, raw({ cwd: "relative" }))).toBeNull();
		expect(parseClaudeSession(51, raw())).toBeNull();
		expect(parseClaudeSession(50, null)).toBeNull();
		expect(parseClaudeSession(50, [])).toBeNull();
	});

	test("cleans a name for display and drops an empty one", () => {
		expect(parseClaudeSession(50, raw({ name: " a\u001b[31mb\n c " }))?.name).toBe("a [31mb c");
		expect(parseClaudeSession(50, raw({ name: "\u0007 " }))?.name).toBeUndefined();
		expect(parseClaudeSession(50, raw({ name: "x".repeat(900) }))?.name).toHaveLength(200);
	});

	test("a tmux session name may hold the separators; one with control characters is dropped", () => {
		expect(parseClaudeSession(50, raw({ tmux: "a:@b:@3.%12" }))?.tmuxSession).toBe("a:@b");
		expect(parseClaudeSession(50, raw({ tmux: "a\u0001:@3.%12" }))?.tmuxSession).toBeUndefined();
		expect(parseClaudeSession(50, raw({ tmux: "nonsense" }))?.tmuxSession).toBeUndefined();
	});
});

test("readClaudeSessions reads only <pid>.json files and survives a broken one", async () => {
	const sessions = join(dir, "sessions");
	mkdirSync(sessions);
	writeFileSync(join(sessions, "50.json"), JSON.stringify(raw()));
	writeFileSync(join(sessions, "51.json"), "{ half");
	writeFileSync(join(sessions, "50.secret.key"), "nope");
	expect((await readClaudeSessions(dir)).map((found) => found.pid)).toEqual([50]);
	expect(await readClaudeSessions(join(dir, "missing"))).toEqual([]);
});

test("the watch tells of a session file appearing or going, not of its status writes", async () => {
	const sessions = join(dir, "sessions");
	mkdirSync(sessions);
	const file = join(sessions, "50.json");
	let changes = 0;
	const stop = watchClaudeSessions(dir, () => {
		changes += 1;
	});
	const settlesAt = async (count: number) => {
		for (let turn = 0; turn < 200 && changes < count; turn += 1) await Bun.sleep(10);
		await Bun.sleep(100);
		expect(changes).toBe(count);
	};
	writeFileSync(file, "{}");
	await settlesAt(1);
	writeFileSync(file, '{"status":"busy"}');
	writeFileSync(join(sessions, "50.secret.key"), "x");
	await settlesAt(1);
	rmSync(file);
	await settlesAt(2);
	stop();
	expect(() => watchClaudeSessions(join(dir, "missing"), () => {})()).not.toThrow();
});

test("the config folder follows CLAUDE_CONFIG_DIR", () => {
	expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: "/cfg" }, "/home/me")).toBe("/cfg");
	expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: " " }, "/home/me")).toBe(join("/home/me", ".claude"));
});

describe("matchClaudeSessions", () => {
	const shells = new Map([
		["tab-a", 10],
		["tab-b", 20],
	]);
	const base = { shells, tmuxClients: [], current: new Map<string, string>() };

	test("a session belongs to the tab whose shell it descends from", () => {
		const parents = new Map([
			[50, 30],
			[30, 20],
			[20, 1],
			[10, 1],
		]);
		const matched = matchClaudeSessions({ ...base, sessions: [session()], parents });
		expect([...matched.keys()]).toEqual(["tab-b"]);
	});

	test("the session nearest the shell wins over one it started", () => {
		const parents = new Map([
			[50, 10],
			[60, 55],
			[55, 50],
		]);
		const inner = session({ pid: 60, sessionId: ID_B, startedAt: 9_000 });
		const matched = matchClaudeSessions({ ...base, sessions: [inner, session()], parents });
		expect(matched.get("tab-a")?.sessionId).toBe(ID_A);
	});

	test("sessions outside every tab, gone from the process table, or in a pid loop match nothing", () => {
		const parents = new Map([
			[50, 99],
			[99, 1],
			[60, 61],
			[61, 60],
		]);
		const matched = matchClaudeSessions({
			...base,
			sessions: [session(), session({ pid: 60 }), session({ pid: 70 })],
			parents,
		});
		expect(matched.size).toBe(0);
	});

	test("a tab showing tmux matches the session inside that tmux session, and only on that server", () => {
		const parents = new Map([
			[15, 10],
			[50, 40],
			[40, 30],
			[30, 1],
		]);
		const inTmux = session({ tmuxSession: "0" });
		const client = { clientPid: 15, serverPid: 30, session: "0" };
		expect(
			matchClaudeSessions({ ...base, sessions: [inTmux], parents, tmuxClients: [client] }).get(
				"tab-a",
			),
		).toEqual(inTmux);
		for (const other of [
			{ ...client, serverPid: 31 },
			{ ...client, session: "1" },
		]) {
			expect(
				matchClaudeSessions({ ...base, sessions: [inTmux], parents, tmuxClients: [other] }).size,
			).toBe(0);
		}
	});

	test("with several sessions in one tmux session, the tab keeps the one it had, else the newest", () => {
		const parents = new Map([
			[15, 10],
			[50, 30],
			[60, 30],
		]);
		const older = session({ tmuxSession: "0" });
		const newer = session({ pid: 60, sessionId: ID_B, startedAt: 2_000, tmuxSession: "0" });
		const input = {
			...base,
			sessions: [older, newer],
			parents,
			tmuxClients: [{ clientPid: 15, serverPid: 30, session: "0" }],
		};
		expect(matchClaudeSessions(input).get("tab-a")).toEqual(newer);
		expect(
			matchClaudeSessions({ ...input, current: new Map([["tab-a", ID_A]]) }).get("tab-a"),
		).toEqual(older);
	});
});

test("parseTmuxClients reads pids and a session name that may hold spaces", () => {
	expect(parseTmuxClients("15\t30\tmy work\nbad\n\n")).toEqual([
		{ clientPid: 15, serverPid: 30, session: "my work" },
	]);
});

describe("probeClaudeTabs", () => {
	const shells = new Map([["tab-a", 10]]);
	function deps(overrides: Partial<ClaudeProbeDeps> = {}): ClaudeProbeDeps {
		return {
			sessions: async () => [session({ name: "Fix the login test" })],
			parents: async () =>
				new Map([
					[50, 10],
					[10, 1],
				]),
			tmuxClients: async () => [],
			command: async () => "/bin/zsh -l",
			...overrides,
		};
	}

	test("answers the tab's session and which processes run", async () => {
		const probe = await probeClaudeTabs(shells, new Map(), deps());
		expect(probe?.matched.get("tab-a")).toEqual({
			pid: 50,
			tab: {
				sessionId: ID_A,
				cwd: "/Users/me/demo",
				status: "idle",
				name: "Fix the login test",
			},
		});
		expect(probe?.running(50)).toBe(true);
		expect(probe?.running(51)).toBe(false);
	});

	test("costs no process snapshot when no session runs and none is followed", async () => {
		let snapshots = 0;
		const quiet = deps({
			sessions: async () => [],
			parents: async () => {
				snapshots += 1;
				return new Map([[10, 1]]);
			},
		});
		expect((await probeClaudeTabs(shells, new Map(), quiet))?.matched.size).toBe(0);
		expect(snapshots).toBe(0);
		await probeClaudeTabs(shells, new Map([["tab-a", ID_A]]), quiet);
		expect(snapshots).toBe(1);
	});

	test("a failed process snapshot answers nothing at all", async () => {
		expect(
			await probeClaudeTabs(shells, new Map(), deps({ parents: async () => null })),
		).toBeNull();
	});

	test("marks a session run by `pm lead`, and asks tmux only when a session is inside it", async () => {
		let asked = 0;
		const tmuxClients = async () => {
			asked += 1;
			return [];
		};
		const lead = await probeClaudeTabs(
			shells,
			new Map(),
			deps({ command: async () => "/Users/me/.local/bin/pm lead", tmuxClients }),
		);
		expect(lead?.matched.get("tab-a")?.tab.pmLead).toBe(true);
		expect(lead?.matched.get("tab-a")?.launcher).toBe(10);
		expect(asked).toBe(0);
		const other = await probeClaudeTabs(
			shells,
			new Map(),
			deps({ command: async () => "vim pm lead", tmuxClients }),
		);
		expect(other?.matched.get("tab-a")?.tab.pmLead).toBeUndefined();
	});
});

describe("transcripts", () => {
	const line = (mode: string) =>
		`${JSON.stringify({ type: "permission-mode", permissionMode: mode, sessionId: ID_A })}\n`;

	test("finds a session's transcript in any project", async () => {
		const project = join(dir, "projects", "-Users-me-demo");
		mkdirSync(project, { recursive: true });
		writeFileSync(join(project, `${ID_A}.jsonl`), line("plan"));
		expect(await findTranscript(dir, ID_A)).toBe(join(project, `${ID_A}.jsonl`));
		expect(await findTranscript(dir, ID_B)).toBeNull();
		expect(await findTranscript(join(dir, "missing"), ID_A)).toBeNull();
	});

	test("reads the last permission mode, however far from the end it is", async () => {
		const path = join(dir, "t.jsonl");
		writeFileSync(path, line("plan") + line("bypassPermissions"));
		expect(await lastPermissionMode(path)).toBe("bypassPermissions");
		appendFileSync(path, line("plan"));
		const filler = `${JSON.stringify({ type: "user", text: "é".repeat(40_000) })}\n`;
		for (let index = 0; index < 12; index += 1) appendFileSync(path, filler);
		expect(await lastPermissionMode(path)).toBe("plan");
	});

	test("an unreadable transcript is an error, never read as 'no plan mode'", async () => {
		await expect(lastPermissionMode(join(dir, "missing"))).rejects.toThrow();
	});

	test("a mode quoted inside a message is not the session's mode", async () => {
		const path = join(dir, "t.jsonl");
		writeFileSync(
			path,
			`${line("bypassPermissions")}${JSON.stringify({ type: "user", text: line("plan") })}\n`,
		);
		expect(await lastPermissionMode(path)).toBe("bypassPermissions");
		writeFileSync(path, "{}\n");
		expect(await lastPermissionMode(path)).toBeNull();
	});
});
