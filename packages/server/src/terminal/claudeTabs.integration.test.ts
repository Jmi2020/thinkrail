import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TerminalTabInfo, Workspace } from "@thinkrail/contracts";
import { removeTree } from "@thinkrail/shared/removeTree";
import {
	loadClaudeTabs,
	saveClaudeTabs,
	saveTerminalSessions,
	saveWorkspaces,
} from "../persistence";
import {
	attachTerminal,
	closeAllTerminals,
	closeTerminalTab,
	closeWorkspaceTerminals,
	listTerminals,
	persistTerminalSessions,
	resetTerminalState,
	reviveTerminalSessions,
	setTerminalPublisher,
	setTerminalTabsPublisher,
	settleClaudeTabs,
	startClaudeTabs,
	writeTerminal,
} from "./terminalManager";

const WS = "ws-1";
const ID = "11111111-1111-4111-8111-111111111111";
const TEST_TIMEOUT_MS = 60_000;

// Registers itself the way Claude Code does, and ends the way it does: file first, then focus reporting off.
const FAKE_CLAUDE = `#!/bin/sh
id="$FAKE_CLAUDE_NEW_ID"
status=idle
printf 'claude %s\\n' "$*" >> "$CLAUDE_CONFIG_DIR/launches"
printf '%s\\n' "$PWD" >> "$CLAUDE_CONFIG_DIR/folders"
while [ $# -gt 0 ]; do
	case "$1" in
		--resume) id="$2"; shift ;;
		ThinkRail*) status=busy ;;
	esac
	shift
done
file="$CLAUDE_CONFIG_DIR/sessions/$$.json"
write() {
	printf '{"pid":%s,"sessionId":"%s","cwd":"%s","startedAt":1,"kind":"interactive","entrypoint":"cli","name":"Session %.4s","status":"%s"}' \\
		"$$" "$id" "$PWD" "$id" "$status" > "$file"
}
# A hang-up signals the group more than once: ignored here, and so in rm, which it would kill before it deletes.
leave() { trap '' HUP INT TERM; rm -f "$file"; printf '\\033[?1004l'; exit 0; }
trap leave HUP INT TERM
printf '\\033[?1004h'
write
while read -r line; do
	case "$line" in
		busy) status=busy; write ;;
		/exit) leave ;;
	esac
done
leave
`;

let dir: string;
let configDir: string;
let tabsPushed: TerminalTabInfo[][];
const NAMES = [
	"THINKRAIL_DATA_DIR",
	"HOME",
	"ZDOTDIR",
	"XDG_CONFIG_HOME",
	"XDG_DATA_HOME",
	"HISTFILE",
	"CLAUDE_CONFIG_DIR",
	"FAKE_CLAUDE_NEW_ID",
	"PATH",
];
const savedEnv = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));

async function until(description: string, ready: () => boolean): Promise<void> {
	const deadline = Date.now() + 20_000;
	while (!ready()) {
		if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}`);
		await Bun.sleep(25);
	}
}

function launches(): string[] {
	const path = join(configDir, "launches");
	return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
}

function sessionPids(): number[] {
	return readdirSync(join(configDir, "sessions")).map((file) => Number.parseInt(file, 10));
}

function writeTranscript(id: string, mode = "bypassPermissions"): void {
	const project = join(configDir, "projects", "demo");
	mkdirSync(project, { recursive: true });
	writeFileSync(
		join(project, `${id}.jsonl`),
		`${JSON.stringify({ type: "permission-mode", permissionMode: mode, sessionId: id })}\n`,
	);
}

async function runClaude(tabKey: string): Promise<string> {
	const { id } = attachTerminal(WS, tabKey, "client-1", { title: "Terminal 1" });
	writeTerminal(id, "claude\r", "client-1");
	await until("the tab to take the session's name", () =>
		listTerminals(WS).some((tab) => tab.tabKey === tabKey && tab.sessionName !== undefined),
	);
	return id;
}

function stopHost(): void {
	settleClaudeTabs();
	persistTerminalSessions();
	closeAllTerminals();
}

async function restartHost(): Promise<void> {
	await until("every old session to exit", () => sessionPids().length === 0);
	resetTerminalState();
	reviveTerminalSessions();
	startClaudeTabs();
}

beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "trpi-claude-tabs-")));
	configDir = join(dir, "claude config");
	const bin = join(dir, "bin");
	for (const path of [join(configDir, "sessions"), bin, join(dir, "worktree")]) {
		mkdirSync(path, { recursive: true });
	}
	writeFileSync(join(bin, "claude"), FAKE_CLAUDE);
	chmodSync(join(bin, "claude"), 0o755);
	const path = `${bin}${delimiter}${savedEnv.PATH ?? ""}`;
	for (const rc of [".zshenv", ".zshrc", ".bashrc", ".bash_profile"]) {
		writeFileSync(join(dir, rc), `export PATH='${path}'\n`);
	}
	mkdirSync(join(dir, "fish", "generated_completions"), { recursive: true });
	Object.assign(process.env, {
		THINKRAIL_DATA_DIR: dir,
		HOME: dir,
		ZDOTDIR: dir,
		XDG_CONFIG_HOME: dir,
		XDG_DATA_HOME: dir,
		HISTFILE: join(dir, ".test_history"),
		CLAUDE_CONFIG_DIR: configDir,
		FAKE_CLAUDE_NEW_ID: ID,
		PATH: path,
	});
	saveWorkspaces([{ id: WS, worktreePath: join(dir, "worktree") } as Workspace]);
	tabsPushed = [];
	setTerminalPublisher(() => "delivered");
	setTerminalTabsPublisher((_workspaceId, tabs) => tabsPushed.push(tabs));
	startClaudeTabs();
});

afterEach(() => {
	for (const pid of sessionPids()) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {}
	}
	resetTerminalState();
	setTerminalPublisher(() => "unavailable");
	setTerminalTabsPublisher(() => {});
	removeTree(dir);
	for (const [name, value] of Object.entries(savedEnv)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
});

describe.skipIf(process.platform === "win32")("Claude sessions in tabs", () => {
	test(
		"a tab takes its session's name and gives it back when the user exits",
		async () => {
			const id = await runClaude("tab-a");
			expect(listTerminals(WS)).toEqual([
				{ tabKey: "tab-a", title: "Terminal 1", sessionName: "Session 1111" },
			]);
			expect(tabsPushed.at(-1)).toEqual(listTerminals(WS));
			writeTerminal(id, "/exit\r", "client-1");
			await until("the name to go", () => listTerminals(WS)[0]?.sessionName === undefined);
			expect(loadClaudeTabs()).toEqual({});
			expect(tabsPushed.at(-1)).toEqual([{ tabKey: "tab-a", title: "Terminal 1" }]);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"a session comes back in its tab and folder with no client, and is told it was cut off",
		async () => {
			writeTranscript(ID);
			const folder = join(dir, "other folder");
			mkdirSync(folder);
			const { id } = attachTerminal(WS, "tab-a", "client-1", { title: "Terminal 1" });
			writeTerminal(id, `cd '${folder}' && claude\r`, "client-1");
			await until("the session", () => listTerminals(WS)[0]?.sessionName !== undefined);
			writeTerminal(id, "busy\r", "client-1");
			await until("busy to be saved", () => loadClaudeTabs()[WS]?.["tab-a"]?.status === "busy");

			stopHost();
			expect(loadClaudeTabs()[WS]?.["tab-a"]?.sessionId).toBe(ID);
			await restartHost();

			expect(listTerminals(WS)[0]?.sessionName).toBe("Session 1111");
			await until("the relaunch", () => launches().length === 2);
			expect(launches()[1]).toStartWith(
				`claude --resume ${ID} --dangerously-skip-permissions ThinkRail closed while you were working`,
			);
			expect(readFileSync(join(configDir, "folders"), "utf8").trim().split("\n")[1]).toBe(folder);
			const attached = attachTerminal(WS, "tab-a", "client-2");
			expect(attached.created).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"a killed host loses nothing: what was saved on change is enough",
		async () => {
			writeTranscript(ID, "plan");
			saveTerminalSessions({ [WS]: [{ tabKey: "tab-a", title: "Terminal 4" }] });
			saveClaudeTabs({
				[WS]: { "tab-a": { sessionId: ID, cwd: join(dir, "gone"), status: "idle", name: "Alpha" } },
			});
			await restartHost();
			await until("the relaunch", () => launches().length === 1);
			expect(launches()[0]).toBe(
				`claude --resume ${ID} --permission-mode plan --allow-dangerously-skip-permissions`,
			);
			expect(readFileSync(join(configDir, "folders"), "utf8").trim()).toBe(join(dir, "worktree"));
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"an exited session, a closed tab and an archived workspace do not come back",
		async () => {
			writeTranscript(ID);
			const exited = await runClaude("tab-a");
			writeTerminal(exited, "/exit\r", "client-1");
			await until("the session to be forgotten", () => Object.keys(loadClaudeTabs()).length === 0);
			stopHost();
			expect(loadClaudeTabs()).toEqual({});

			await restartHost();
			await runClaude("tab-b");
			expect(closeTerminalTab(WS, "tab-b", true).closed).toBe(true);
			expect(loadClaudeTabs()).toEqual({});

			await until("the closed tab's session to end", () => sessionPids().length === 0);
			await runClaude("tab-c");
			closeWorkspaceTerminals(WS);
			expect(loadClaudeTabs()).toEqual({});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"a session killed while the host runs is kept for the next run",
		async () => {
			await runClaude("tab-a");
			const [pid] = sessionPids();
			if (pid === undefined) throw new Error("no session");
			process.kill(pid, "SIGKILL");
			await Bun.sleep(5_000);
			expect(loadClaudeTabs()[WS]?.["tab-a"]?.sessionId).toBe(ID);
			expect(launches()).toHaveLength(1);
		},
		TEST_TIMEOUT_MS,
	);

	test("a damaged or tampered record is ignored", () => {
		saveTerminalSessions({ [WS]: [{ tabKey: "tab-a", title: "Terminal 1" }] });
		const good = { sessionId: ID, cwd: "/", status: "idle", name: "Alpha" };
		for (const [bad, kept] of [
			[{}, true],
			[{ sessionId: "$(touch x)" }, false],
			[{ cwd: "relative" }, false],
			[{ tmuxSession: "0\u0003touch x\r" }, false],
		] as const) {
			saveClaudeTabs({ [WS]: { "tab-a": { ...good, ...bad } } });
			resetTerminalState();
			reviveTerminalSessions();
			expect(listTerminals(WS)[0]?.sessionName).toBe(kept ? "Alpha" : undefined);
		}
	});
});
