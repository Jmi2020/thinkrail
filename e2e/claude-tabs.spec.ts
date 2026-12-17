import { type ChildProcess, spawn } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { stripAmbientPiCredentials } from "@thinkrail/shared/ambientCredentials";
import { removeTree } from "@thinkrail/shared/removeTree";
import { toolHomeEnv } from "@thinkrail/shared/toolHomes";
import { E2E_BASE_CONFIG } from "./fixtures/analyticsConsent";
import {
	enterDefaultWorkspace,
	openTerminal,
	runInTerminal,
	waitTerminalReady,
} from "./fixtures/app";
import { hermeticE2ePath, hermeticE2eShell, resolveBunExecutable } from "./fixtures/executables";
import { gitQuiet } from "./fixtures/git";
import {
	E2E_FAKE_BIN_DIR,
	E2E_RESTART_DATA_DIR,
	E2E_RESTART_HOST_LOG,
	E2E_RESTART_PORT,
} from "./fixtures/paths";

const BASE = `http://localhost:${E2E_RESTART_PORT}`;
const DATA_DIR = E2E_RESTART_DATA_DIR;
const REPO = join(DATA_DIR, "sample-project");
const HOME_DIR = join(DATA_DIR, "home");
const CLAUDE_DIR = join(DATA_DIR, "claude");
const BIN_DIR = join(DATA_DIR, "bin");
const PICK_POINTER = join(DATA_DIR, "pick-dir");
const rootDir = fileURLToPath(new URL("..", import.meta.url));

// Claude Code's outside: a session file while it runs, gone before it exits. Each new session counts up.
const FAKE_CLAUDE = `#!/bin/sh
printf 'claude %s\\n' "$*" >> "$CLAUDE_CONFIG_DIR/launches"
id=
while [ $# -gt 0 ]; do
	[ "$1" = --resume ] && id="$2"
	shift
done
if [ -z "$id" ]; then
	count=$(($(wc -l < "$CLAUDE_CONFIG_DIR/launches")))
	id="0000000$count-1111-4111-8111-111111111111"
	printf '{"type":"permission-mode","permissionMode":"bypassPermissions"}\\n' \\
		> "$CLAUDE_CONFIG_DIR/projects/demo/$id.jsonl"
fi
file="$CLAUDE_CONFIG_DIR/sessions/$$.json"
# A hang-up signals the group more than once: ignored here, and so in rm, which it would kill before it deletes.
leave() { trap '' HUP INT TERM; rm -f "$file"; printf '\\033[?1004l'; exit 0; }
trap leave HUP INT TERM
printf '\\033[?1004h'
printf '{"pid":%s,"sessionId":"%s","cwd":"%s","startedAt":1,"kind":"interactive","entrypoint":"cli","name":"Session %.8s","status":"idle"}' \\
	"$$" "$id" "$PWD" "$id" > "$file"
while read -r line; do
	# The browser terminal also sends focus reports, in front of what is typed.
	case "$line" in */exit) leave ;; esac
done
leave
`;

let host: ChildProcess | null = null;

function seedState(): void {
	removeTree(DATA_DIR);
	for (const dir of [REPO, HOME_DIR, BIN_DIR, join(CLAUDE_DIR, "sessions")]) {
		mkdirSync(dir, { recursive: true });
	}
	mkdirSync(join(CLAUDE_DIR, "projects", "demo"), { recursive: true });
	writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify(E2E_BASE_CONFIG));
	writeFileSync(join(BIN_DIR, "claude"), FAKE_CLAUDE);
	chmodSync(join(BIN_DIR, "claude"), 0o755);
	for (const rc of [".zshrc", ".bashrc", ".bash_profile"]) {
		writeFileSync(join(HOME_DIR, rc), `export PATH='${BIN_DIR}':"$PATH"\n`);
	}
	writeFileSync(PICK_POINTER, REPO);
	gitQuiet(REPO, "init", "-b", "main");
	gitQuiet(REPO, "config", "user.email", "e2e@thinkrail.test");
	gitQuiet(REPO, "config", "user.name", "ThinkRail E2E");
	gitQuiet(REPO, "config", "commit.gpgsign", "false");
	gitQuiet(REPO, "commit", "--allow-empty", "-m", "init");
}

async function startHost(): Promise<void> {
	const log = openSync(E2E_RESTART_HOST_LOG, "a");
	host = spawn(resolveBunExecutable(), ["packages/server/src/dev.ts"], {
		cwd: rootDir,
		stdio: ["ignore", log, log],
		env: stripAmbientPiCredentials({
			...process.env,
			THINKRAIL_PORT: String(E2E_RESTART_PORT),
			THINKRAIL_STATIC_DIR: join(rootDir, "apps", "web", "dist"),
			THINKRAIL_DATA_DIR: DATA_DIR,
			THINKRAIL_PICK_DIR: PICK_POINTER,
			THINKRAIL_GH_OFFLINE: "1",
			...toolHomeEnv(HOME_DIR),
			PI_CODING_AGENT_DIR: join(DATA_DIR, "pi-agent"),
			PI_OFFLINE: "1",
			PATH: hermeticE2ePath(E2E_FAKE_BIN_DIR),
			SHELL: hermeticE2eShell(E2E_FAKE_BIN_DIR),
			CLAUDE_CONFIG_DIR: CLAUDE_DIR,
			CI: "1",
		}),
	});
	await expect
		.poll(async () => (await fetch(`${BASE}/health`).catch(() => null))?.ok, { timeout: 60_000 })
		.toBe(true);
}

async function stopHost(signal: NodeJS.Signals): Promise<void> {
	const proc = host;
	host = null;
	if (!proc || proc.exitCode !== null) return;
	const exited = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
	proc.kill(signal);
	await exited;
}

async function restartHost(page: Page, signal: NodeJS.Signals): Promise<void> {
	await stopHost(signal);
	await expect.poll(() => readdirSync(join(CLAUDE_DIR, "sessions")).length).toBe(0);
	await startHost();
	await page.reload();
	await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "connected");
}

function launches(): string[] {
	const path = join(CLAUDE_DIR, "launches");
	return existsSync(path) ? readFileSync(path, "utf8").trimEnd().split("\n") : [];
}

test.skip(process.platform === "win32", "Windows has no process-table lookup");

test.afterEach(async () => {
	await stopHost("SIGKILL");
	removeTree(DATA_DIR);
});

test("a tab shows its Claude session, which returns by itself after the host dies unless the user closed it", async ({
	page,
}) => {
	test.setTimeout(180_000);
	seedState();
	await startHost();
	await page.goto(BASE);
	await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "connected");
	await page.getByTestId("add-project-menu").click();
	await page.getByTestId("menu-open-project").click();
	await expect(page.getByTestId("project-item").first()).toBeVisible();
	await enterDefaultWorkspace(page);
	const tabs = page.getByTestId("terminal-tab");
	if ((await tabs.count()) === 0) await openTerminal(page);
	await waitTerminalReady(page);

	await runInTerminal(page, "claude");
	await expect(tabs.filter({ hasText: "Session 00000001" })).toHaveCount(1);
	await openTerminal(page);
	await expect(tabs.filter({ hasText: "Terminal 2" })).toHaveCount(1);
	await runInTerminal(page, "claude");
	await expect(tabs.filter({ hasText: "Session 00000002" })).toHaveCount(1);
	await openTerminal(page);
	await runInTerminal(page, "claude");
	const third = tabs.filter({ hasText: "Session 00000003" });
	await expect(third).toHaveCount(1);
	await page.keyboard.type("/exit");
	await page.keyboard.press("Enter");
	await expect(third).toHaveCount(0, { timeout: 15_000 });
	await expect(tabs.filter({ hasText: "Terminal 3" })).toHaveCount(1);

	await restartHost(page, "SIGKILL");
	await expect(tabs.filter({ hasText: "Session 00000001" })).toHaveCount(1);
	await expect(tabs.filter({ hasText: "Session 00000002" })).toHaveCount(1);
	await expect(tabs.filter({ hasText: "Terminal 3" })).toHaveCount(1);
	const resume = (count: number) =>
		`claude --resume 0000000${count}-1111-4111-8111-111111111111 --dangerously-skip-permissions`;
	await expect
		.poll(() => launches().slice(3).sort(), { timeout: 60_000 })
		.toEqual([resume(1), resume(2)]);

	const second = tabs.filter({ hasText: "Session 00000002" });
	await second.hover();
	await second.getByTestId("terminal-tab-close").click();
	await page.getByTestId("terminal-close-busy-confirm").click();
	await expect(tabs).toHaveCount(2);

	await restartHost(page, "SIGTERM");
	await expect(tabs.filter({ hasText: "Session 00000001" })).toHaveCount(1);
	await expect.poll(() => launches().slice(5), { timeout: 60_000 }).toEqual([resume(1)]);
	await expect(tabs).toHaveCount(2);
});
