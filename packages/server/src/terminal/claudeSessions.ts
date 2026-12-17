import { existsSync, readdirSync, watch } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { PersistedClaudeTab } from "../persistence";
import { parseProcessTable, runExecutable, runSystemTool } from "./processCwd";

export interface ClaudeSession {
	pid: number;
	sessionId: string;
	cwd: string;
	status: string;
	startedAt: number;
	name?: string;
	tmuxSession?: string;
}

export interface TmuxClient {
	clientPid: number;
	serverPid: number;
	session: string;
}

export interface MatchedClaudeTab {
	pid: number;
	tab: PersistedClaudeTab;
	/** The `pm lead` process that runs, and on a refresh replaces, this session. */
	launcher?: number;
}

export interface ClaudeProbe {
	matched: ReadonlyMap<string, MatchedClaudeTab>;
	running(pid: number): boolean;
}

export interface ClaudeProbeDeps {
	sessions(): Promise<ClaudeSession[]>;
	parents(): Promise<ReadonlyMap<number, number> | null>;
	tmuxClients(): Promise<TmuxClient[]>;
	command(pid: number): Promise<string | null>;
}

const SESSION_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SESSION_FILE_RE = /^(\d+)\.json$/;
const TMUX_LOCATION_RE = /^(.+):@\d+\.%\d+$/s;
const PM_LEAD_RE = /^(?:\S*\/)?pm lead(?:\s|$)/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]+/g;
const MAX_NAME_LENGTH = 200;
const MAX_ANCESTORS = 32;
const HALF_WRITTEN_RETRY_MS = 50;
const USER_TOOL_FALLBACK_PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
const MODE_READ_BYTES = 64 * 1024;
const MODE_READ_LIMIT_BYTES = 64 * 1024 * 1024;

export function isClaudeSessionId(value: unknown): value is string {
	return typeof value === "string" && value.length === 36 && SESSION_ID_RE.test(value);
}

export function claudeConfigDir(
	env: Record<string, string | undefined> = process.env,
	home = homedir(),
): string {
	return env.CLAUDE_CONFIG_DIR?.trim() ? env.CLAUDE_CONFIG_DIR : join(home, ".claude");
}

export function sessionFilePid(file: string): number | null {
	const match = SESSION_FILE_RE.exec(file);
	return match ? Number(match[1]) : null;
}

function displayName(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const name = value.replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
	return name.slice(0, MAX_NAME_LENGTH).trim() || undefined;
}

/** Such a name is typed into a shell, where a control character would act on the line instead of naming anything. */
export function isTmuxSessionName(value: unknown): value is string {
	return typeof value === "string" && value !== "" && value.search(CONTROL_RE) === -1;
}

function tmuxSessionName(value: unknown): string | undefined {
	const name = typeof value === "string" ? TMUX_LOCATION_RE.exec(value)?.[1] : undefined;
	return isTmuxSessionName(name) ? name : undefined;
}

export function parseClaudeSession(pid: number, raw: unknown): ClaudeSession | null {
	if (!raw || typeof raw !== "object") return null;
	const value = raw as Record<string, unknown>;
	if (value.pid !== pid || value.kind !== "interactive" || value.entrypoint !== "cli") return null;
	if (!isClaudeSessionId(value.sessionId)) return null;
	if (typeof value.cwd !== "string" || !isAbsolute(value.cwd)) return null;
	const name = displayName(value.name);
	const tmuxSession = tmuxSessionName(value.tmux);
	return {
		pid,
		sessionId: value.sessionId,
		cwd: value.cwd,
		status: typeof value.status === "string" ? value.status : "idle",
		startedAt: typeof value.startedAt === "number" ? value.startedAt : 0,
		...(name === undefined ? {} : { name }),
		...(tmuxSession === undefined ? {} : { tmuxSession }),
	};
}

async function readSessionFile(path: string, pid: number): Promise<ClaudeSession | null> {
	for (const retry of [true, false]) {
		try {
			return parseClaudeSession(pid, JSON.parse(await readFile(path, "utf8")));
		} catch (error) {
			if (!retry || !(error instanceof SyntaxError)) return null;
			await Bun.sleep(HALF_WRITTEN_RETRY_MS);
		}
	}
	return null;
}

export async function readClaudeSessions(configDir: string): Promise<ClaudeSession[]> {
	const dir = join(configDir, "sessions");
	const files = await readdir(dir).catch((): string[] => []);
	const sessions = await Promise.all(
		files.map((file) => {
			const pid = sessionFilePid(file);
			return pid === null ? null : readSessionFile(join(dir, file), pid);
		}),
	);
	return sessions.filter((session) => session !== null);
}

export function watchClaudeSessions(configDir: string, onChange: () => void): () => void {
	const dir = join(configDir, "sessions");
	try {
		const known = new Set(readdirSync(dir).filter((file) => sessionFilePid(file) !== null));
		const watcher = watch(dir, (_event, file) => {
			if (typeof file !== "string" || sessionFilePid(file) === null) return;
			const exists = existsSync(join(dir, file));
			if (exists === known.has(file)) return;
			if (exists) known.add(file);
			else known.delete(file);
			onChange();
		});
		watcher.on("error", () => watcher.close());
		watcher.unref();
		return () => watcher.close();
	} catch {
		return () => {};
	}
}

function ancestry(pid: number, parents: ReadonlyMap<number, number>): number[] {
	const chain: number[] = [];
	let current = parents.has(pid) ? pid : undefined;
	while (current !== undefined && chain.length < MAX_ANCESTORS && !chain.includes(current)) {
		chain.push(current);
		current = parents.get(current);
	}
	return chain;
}

export function matchClaudeSessions(input: {
	shells: ReadonlyMap<string, number>;
	sessions: readonly ClaudeSession[];
	parents: ReadonlyMap<number, number>;
	tmuxClients: readonly TmuxClient[];
	current: ReadonlyMap<string, string>;
}): Map<string, ClaudeSession> {
	const { shells, sessions, parents, tmuxClients, current } = input;
	const indexByShell = new Map([...shells].map(([index, pid]) => [pid, index]));
	const tabAbove = (pid: number): { index: string; depth: number } | null => {
		const chain = ancestry(pid, parents);
		for (const [depth, ancestor] of chain.entries()) {
			const index = indexByShell.get(ancestor);
			if (index !== undefined) return { index, depth };
		}
		return null;
	};

	const nearest = new Map<string, { session: ClaudeSession; depth: number }>();
	for (const session of sessions) {
		const found = tabAbove(session.pid);
		if (!found) continue;
		const best = nearest.get(found.index);
		if (!best || found.depth < best.depth) {
			nearest.set(found.index, { session, depth: found.depth });
		}
	}
	const matched = new Map([...nearest].map(([index, { session }]) => [index, session]));

	for (const client of tmuxClients) {
		const index = tabAbove(client.clientPid)?.index;
		if (index === undefined || matched.has(index)) continue;
		const inside = sessions
			.filter(
				(session) =>
					session.tmuxSession === client.session &&
					ancestry(session.pid, parents).includes(client.serverPid),
			)
			.sort((a, b) => b.startedAt - a.startedAt);
		const shown =
			inside.find((session) => session.sessionId === current.get(index)) ?? inside.at(0);
		if (shown) matched.set(index, shown);
	}
	return matched;
}

export function parseTmuxClients(output: string): TmuxClient[] {
	return output.split("\n").flatMap((line) => {
		const [client, server, ...name] = line.split("\t");
		const clientPid = Number(client);
		const serverPid = Number(server);
		const session = name.join("\t");
		return clientPid > 0 && serverPid > 0 && session ? [{ clientPid, serverPid, session }] : [];
	});
}

export function isPmLead(command: string | null): boolean {
	return command !== null && PM_LEAD_RE.test(command);
}

export async function probeClaudeTabs(
	shells: ReadonlyMap<string, number>,
	current: ReadonlyMap<string, string>,
	deps: ClaudeProbeDeps,
): Promise<ClaudeProbe | null> {
	const sessions = await deps.sessions();
	if (sessions.length === 0 && current.size === 0) {
		return { matched: new Map(), running: () => false };
	}
	const parents = await deps.parents();
	if (!parents) return null;
	const tmuxClients = sessions.some((session) => session.tmuxSession !== undefined)
		? await deps.tmuxClients()
		: [];
	const matched = await Promise.all(
		[...matchClaudeSessions({ shells, sessions, parents, tmuxClients, current })].map(
			async ([index, { pid, startedAt: _, ...tab }]) => {
				const parent = parents.get(pid);
				const found: MatchedClaudeTab =
					parent !== undefined && isPmLead(await deps.command(parent))
						? { pid, tab: { ...tab, pmLead: true }, launcher: parent }
						: { pid, tab };
				return [index, found] as const;
			},
		),
	);
	return { matched: new Map(matched), running: (pid) => parents.has(pid) };
}

async function processParents(): Promise<Map<number, number> | null> {
	const result = await runSystemTool(["ps", "-A", "-o", "pid=,ppid="]);
	if (!result || result.timedOut || result.exitCode !== 0) return null;
	const parents = new Map<number, number>();
	for (const [parent, children] of parseProcessTable(result.stdout)) {
		for (const child of children) parents.set(child, parent);
	}
	return parents.size > 0 ? parents : null;
}

async function runTmux(args: readonly string[]): Promise<string | null> {
	const path = `${process.env.PATH ?? ""}:${USER_TOOL_FALLBACK_PATH}`;
	const tmux = Bun.which("tmux", { PATH: path });
	if (!tmux) return null;
	const { TMUX_TMPDIR } = process.env;
	const env = { PATH: path, ...(TMUX_TMPDIR ? { TMUX_TMPDIR } : {}) };
	const result = await runExecutable([tmux, "-u", ...args], env);
	return result && !result.timedOut && result.exitCode === 0 ? result.stdout : null;
}

async function systemTmuxClients(): Promise<TmuxClient[]> {
	const format = "#{client_pid}\t#{pid}\t#{session_name}";
	return parseTmuxClients((await runTmux(["list-clients", "-F", format])) ?? "");
}

export async function tmuxSessionExists(name: string): Promise<boolean> {
	return (await runTmux(["has-session", "-t", `=${name}`])) !== null;
}

async function processCommand(pid: number): Promise<string | null> {
	const result = await runSystemTool(["ps", "-o", "command=", "-p", String(pid)]);
	return result && !result.timedOut && result.exitCode === 0 ? result.stdout.trim() : null;
}

export async function isPmLeadRunning(): Promise<boolean> {
	const result = await runSystemTool(["ps", "-A", "-o", "command="]);
	return result?.stdout.split("\n").some((command) => isPmLead(command.trim())) ?? false;
}

export function systemClaudeProbe(): ClaudeProbeDeps {
	const commands = new Map<number, string>();
	return {
		sessions: () => readClaudeSessions(claudeConfigDir()),
		parents: async () => {
			const parents = await processParents();
			for (const pid of commands.keys()) if (parents && !parents.has(pid)) commands.delete(pid);
			return parents;
		},
		tmuxClients: systemTmuxClients,
		command: async (pid) => {
			const known = commands.get(pid);
			if (known !== undefined) return known;
			const command = await processCommand(pid);
			if (command) commands.set(pid, command);
			return command;
		},
	};
}

export function isProcessRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

export async function findTranscript(configDir: string, sessionId: string): Promise<string | null> {
	const projects = join(configDir, "projects");
	const folders = await readdir(projects).catch((): string[] => []);
	const found = await Promise.all(
		folders.map(async (folder) => {
			const path = join(projects, folder, `${sessionId}.jsonl`);
			return (await stat(path).catch(() => null))?.isFile() ? path : null;
		}),
	);
	return found.find((path) => path !== null) ?? null;
}

function permissionModeOf(line: string): string | null {
	if (!line.includes('"permission-mode"')) return null;
	try {
		const entry = JSON.parse(line) as { type?: unknown; permissionMode?: unknown };
		return entry.type === "permission-mode" && typeof entry.permissionMode === "string"
			? entry.permissionMode
			: null;
	} catch {
		return null;
	}
}

export async function lastPermissionMode(transcript: string): Promise<string | null> {
	const file = await open(transcript, "r");
	try {
		const { size } = await file.stat();
		for (let length = MODE_READ_BYTES; ; length *= 4) {
			const start = Math.max(0, size - length);
			const buffer = Buffer.alloc(size - start);
			await file.read(buffer, 0, buffer.length, start);
			const lines = buffer.toString("utf8").split("\n");
			for (const line of lines.reverse()) {
				const mode = permissionModeOf(line);
				if (mode !== null) return mode;
			}
			if (start === 0 || length >= MODE_READ_LIMIT_BYTES) return null;
		}
	} finally {
		await file.close();
	}
}
