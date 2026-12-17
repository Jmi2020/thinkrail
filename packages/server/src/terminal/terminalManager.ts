import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type {
	TerminalDataPush,
	TerminalDetachedPush,
	TerminalExitPush,
	TerminalTabInfo,
} from "@thinkrail/contracts";
import { TERMINAL_REPLAY_KB, WS_CHANNELS } from "@thinkrail/contracts";
import { type IPty, spawn } from "bun-pty";
import { logger } from "../log";
import {
	loadClaudeTabs,
	loadConfig,
	loadTerminalSessions,
	loadWorkspaces,
	type PersistedClaudeTab,
	type PersistedClaudeTabs,
	type PersistedTerminalSessions,
	saveClaudeTabs,
	saveTerminalSessions,
} from "../persistence";
import { planClaudeRelaunch, systemClaudeRelaunch } from "./claudeRelaunch";
import {
	claudeConfigDir,
	isClaudeSessionId,
	isProcessRunning,
	isTmuxSessionName,
	probeClaudeTabs,
	systemClaudeProbe,
	watchClaudeSessions,
} from "./claudeSessions";
import { createClaudeTabTracker } from "./claudeTabs";
import { createTerminalCompletionQueue } from "./completionQueue";
import {
	createOutputBatcher,
	type OutputBatcher,
	type TerminalDeliveryResult,
} from "./outputBatcher";
import { createOutputRecorder, type OutputRecorder } from "./outputRecorder";
import {
	createWorkingDirectoryCache,
	processWorkingDirectories,
	systemProcessTable,
} from "./processCwd";
import { terminalPtyEnv } from "./ptyEnv";
import { nudgePtyRedraw, type PtyGrid, resizePtyIfChanged } from "./ptyGrid";
import { terminalShell, terminalShellArgs, terminalShellStartFailure } from "./shellArgs";
import { hasChildProcesses } from "./shellBusy";

type PushToClient = (clientKey: string, channel: string, data: unknown) => TerminalDeliveryResult;

interface TerminalEntry {
	pty: IPty;
	workspaceId: string;
	tabKey: string;
	attachedClient: string | null;
	output: OutputBatcher;
	recorder: OutputRecorder;
	grid: PtyGrid;
}

interface TabRecord {
	tabKey: string;
	title: string;
}

const OUTPUT_BATCH = {
	flushMs: 8,
	maxBatchChars: 32_768,
	maxPendingChars: 1_048_576,
} as const;
const MAX_TERMINAL_TABS_PER_WORKSPACE = 256;
const MAX_TERMINAL_TAB_KEY_LENGTH = 500;
const MAX_TERMINAL_TITLE_LENGTH = 1000;

const BRACKETED_PASTE_ON = "\u001b[?2004h";
const LINE_EDITOR_WAIT_MS = 5_000;

const log = logger("terminal");

const terminals = new Map<string, TerminalEntry>();
const ptyByTab = new Map<string, string>();
const tabsByWorkspace = new Map<string, TabRecord[]>();
const pendingReplay = new Map<string, string>();

const TAB_INDEX_SEP = "\u0000";

function tabIndex(workspaceId: string, tabKey: string): string {
	return `${workspaceId}${TAB_INDEX_SEP}${tabKey}`;
}

function parseTabIndex(index: string): { workspaceId: string; tabKey: string } {
	const at = index.indexOf(TAB_INDEX_SEP);
	return { workspaceId: index.slice(0, at), tabKey: index.slice(at + TAB_INDEX_SEP.length) };
}

let pushToClient: PushToClient = () => "unavailable";
export function setTerminalPublisher(fn: PushToClient): void {
	pushToClient = fn;
}

let broadcastTabs: (workspaceId: string, tabs: TerminalTabInfo[]) => void = () => {};
export function setTerminalTabsPublisher(
	fn: (workspaceId: string, tabs: TerminalTabInfo[]) => void,
): void {
	broadcastTabs = fn;
}

function membershipChanged(workspaceId: string): void {
	broadcastTabs(workspaceId, listTerminals(workspaceId));
	persistTerminalSessions();
}

function entryForTab(index: string): TerminalEntry | undefined {
	const id = ptyByTab.get(index);
	return id === undefined ? undefined : terminals.get(id);
}

let lastClaudeFailure = "";
const claudeProbe = systemClaudeProbe();
const claudeRelaunch = systemClaudeRelaunch();

const claudeTabs = createClaudeTabTracker({
	shells: () =>
		new Map(
			[...terminals.values()].map((entry) => [
				tabIndex(entry.workspaceId, entry.tabKey),
				entry.pty.pid,
			]),
		),
	focusReportingOn: (index) => entryForTab(index)?.recorder.focusReporting() ?? false,
	open: (index) => {
		const { workspaceId, tabKey } = parseTabIndex(index);
		if (!entryForTab(index)) startTab(workspaceId, tabKey, null, {});
	},
	renamed: (index) => {
		const { workspaceId } = parseTabIndex(index);
		broadcastTabs(workspaceId, listTerminals(workspaceId));
	},
	save: (tabs) => {
		const saved: PersistedClaudeTabs = {};
		for (const [index, tab] of tabs) {
			const { workspaceId, tabKey } = parseTabIndex(index);
			saved[workspaceId] = { ...saved[workspaceId], [tabKey]: tab };
		}
		try {
			saveClaudeTabs(saved);
		} catch (error) {
			log.warn("could not save which tabs run Claude sessions", error);
		}
	},
	probe: (shells, current) =>
		shells.size === 0
			? Promise.resolve({ matched: new Map(), running: () => false })
			: probeClaudeTabs(shells, current, claudeProbe),
	plan: async (tab) => {
		const plan = await planClaudeRelaunch(tab, claudeRelaunch);
		if (plan.kind === "skip") log.info(`not reopening a Claude session: ${plan.reason}`);
		return plan;
	},
	isRunning: isProcessRunning,
	failed: (error) => {
		if (String(error) === lastClaudeFailure) return;
		lastClaudeFailure = String(error);
		log.warn("following Claude sessions in tabs failed", error);
	},
	watch: (onChange) => watchClaudeSessions(claudeConfigDir(), onChange),
	now: Date.now,
	sleep: (ms) =>
		new Promise((resolve) => {
			setTimeout(resolve, ms).unref();
		}),
});

const completions = createTerminalCompletionQueue((clientKey, channel, data) =>
	pushToClient(clientKey, channel, data),
);

const DEFAULT_PTY_SIZE = { cols: 80, rows: 24 } as const;
const CWD_CACHE_MS = 1_000;

const workingDirectories = createWorkingDirectoryCache({
	ttlMs: CWD_CACHE_MS,
	lookup: (pid) => processWorkingDirectories(pid, systemProcessTable()),
});

function replayBudgetChars(): number {
	const configured = loadConfig().terminalReplayKb;
	const kb = Number.isFinite(configured)
		? Math.min(Math.max(Math.trunc(configured), TERMINAL_REPLAY_KB.min), TERMINAL_REPLAY_KB.max)
		: TERMINAL_REPLAY_KB.default;
	return kb * 1024;
}

function tabsFor(workspaceId: string): TabRecord[] {
	let tabs = tabsByWorkspace.get(workspaceId);
	if (!tabs) {
		tabs = [];
		tabsByWorkspace.set(workspaceId, tabs);
	}
	return tabs;
}

function isValidTerminalTabKey(value: unknown): value is string {
	return (
		typeof value === "string" && value.length > 0 && value.length <= MAX_TERMINAL_TAB_KEY_LENGTH
	);
}

function assertTerminalTabKey(tabKey: string): void {
	if (!isValidTerminalTabKey(tabKey)) throw new Error("Invalid terminal tab key");
}

function isValidTerminalTitle(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= MAX_TERMINAL_TITLE_LENGTH;
}

function assertTerminalTitle(title: string): void {
	if (!isValidTerminalTitle(title)) throw new Error("Invalid terminal title");
}

const TERMINAL_GRID_DIMENSION = { min: 1, max: 32_767 } as const;

function assertTerminalGridDimension(value: unknown): void {
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < TERMINAL_GRID_DIMENSION.min ||
		value > TERMINAL_GRID_DIMENSION.max
	) {
		throw new Error("Invalid terminal size");
	}
}

function assertTerminalData(data: unknown): void {
	if (typeof data !== "string") throw new Error("Invalid terminal input");
}

function assertTerminalCatalogCapacity(tabs: readonly TabRecord[]): void {
	if (tabs.length >= MAX_TERMINAL_TABS_PER_WORKSPACE) {
		throw new Error(
			`Terminal tabs are limited to ${MAX_TERMINAL_TABS_PER_WORKSPACE} per workspace`,
		);
	}
}

function isDirectory(path: string): boolean {
	return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function lineEditorReady(pty: IPty): Promise<void> {
	return new Promise((resolve) => {
		const finish = (): void => {
			clearTimeout(timer);
			listener.dispose();
			resolve();
		};
		const timer = setTimeout(finish, LINE_EDITOR_WAIT_MS);
		const listener = pty.onData((data) => {
			if (data.includes(BRACKETED_PASTE_ON)) finish();
		});
	});
}

function spawnForTab(
	workspaceId: string,
	tabKey: string,
	clientKey: string | null,
	size: { cols?: number; rows?: number },
	revived: string | undefined,
): { id: string; entry: TerminalEntry } {
	const ws = loadWorkspaces().find((w) => w.id === workspaceId);
	if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);

	const preference = loadConfig().terminalWindowsShell;
	const shell = terminalShell(process.platform, process.env, preference);
	const grid = {
		cols: size.cols ?? DEFAULT_PTY_SIZE.cols,
		rows: size.rows ?? DEFAULT_PTY_SIZE.rows,
	};
	const index = tabIndex(workspaceId, tabKey);
	const returning = claudeTabs.returning(index);
	let pty: IPty;
	try {
		pty = spawn(shell, terminalShellArgs(process.platform), {
			name: "xterm-256color",
			cwd: returning && isDirectory(returning.cwd) ? returning.cwd : ws.worktreePath,
			...grid,
			env: terminalPtyEnv(process.platform, process.env),
		});
	} catch (cause) {
		throw new Error(terminalShellStartFailure(process.platform, process.env, preference), {
			cause,
		});
	}

	const id = randomUUID();
	const recorder = createOutputRecorder({ maxChars: replayBudgetChars() });
	if (revived !== undefined) recorder.restore(revived);
	const output = createOutputBatcher({
		...OUTPUT_BATCH,
		onFlush: ({ data, truncated }) => {
			const entry = terminals.get(id);
			if (!entry?.attachedClient) return "unavailable";
			const push: TerminalDataPush = { id, data, truncated };
			return pushToClient(entry.attachedClient, WS_CHANNELS.terminalData, push);
		},
	});
	const entry: TerminalEntry = {
		pty,
		workspaceId,
		tabKey,
		attachedClient: clientKey,
		output,
		recorder,
		grid,
	};
	terminals.set(id, entry);
	ptyByTab.set(index, id);
	if (returning) {
		void claudeTabs.relaunch(index, {
			ready: lineEditorReady(pty),
			type: (command) => {
				if (terminals.get(id) === entry) pty.write(`${command}\r`);
			},
		});
	}

	pty.onData((data) => {
		recorder.push(data);
		output.push(data);
	});
	pty.onExit(({ exitCode }) => {
		if (terminals.get(id) !== entry) return;
		terminals.delete(id);
		ptyByTab.delete(index);
		const finalScreen = recorder.snapshot();
		if (finalScreen) pendingReplay.set(index, finalScreen);
		recorder.dispose();
		const finalBatch = output.finish();
		const data: TerminalDataPush | undefined = finalBatch
			? { id, data: finalBatch.data, truncated: finalBatch.truncated }
			: undefined;
		const exit: TerminalExitPush = { id, exitCode };
		if (entry.attachedClient) {
			completions.enqueue(entry.attachedClient, { ...(data ? { data } : {}), exit });
		}
	});
	return { id, entry };
}

function startTab(
	workspaceId: string,
	tabKey: string,
	clientKey: string | null,
	size: { cols?: number; rows?: number },
): { id: string; entry: TerminalEntry } {
	const index = tabIndex(workspaceId, tabKey);
	const started = spawnForTab(workspaceId, tabKey, clientKey, size, pendingReplay.get(index));
	pendingReplay.delete(index);
	return started;
}

export function reserveTerminal(
	workspaceId: string,
	tabKey: string,
	title: string,
): TerminalTabInfo {
	assertTerminalTabKey(tabKey);
	assertTerminalTitle(title);
	const tabs = tabsFor(workspaceId);
	const existing = tabs.find((tab) => tab.tabKey === tabKey);
	if (existing) return { tabKey: existing.tabKey, title: existing.title };
	assertTerminalCatalogCapacity(tabs);
	const tab = { tabKey, title };
	tabs.push(tab);
	try {
		persistTerminalSessions();
	} catch (error) {
		tabs.pop();
		if (tabs.length === 0) tabsByWorkspace.delete(workspaceId);
		throw error;
	}
	broadcastTabs(workspaceId, listTerminals(workspaceId));
	return tab;
}

export interface AttachResult {
	id: string;
	created: boolean;
	replay?: string;
}

export function attachTerminal(
	workspaceId: string,
	tabKey: string,
	clientKey: string,
	options: { title?: string; cols?: number; rows?: number } = {},
): AttachResult {
	assertTerminalTabKey(tabKey);
	if (options.title !== undefined) assertTerminalTitle(options.title);
	if (options.cols !== undefined) assertTerminalGridDimension(options.cols);
	if (options.rows !== undefined) assertTerminalGridDimension(options.rows);
	const tabs = tabsFor(workspaceId);
	const isNewTab = !tabs.some((tab) => tab.tabKey === tabKey);
	if (isNewTab) {
		assertTerminalCatalogCapacity(tabs);
		tabs.push({ tabKey, title: options.title ?? `Terminal ${tabs.length + 1}` });
	}

	const index = tabIndex(workspaceId, tabKey);
	const existingId = ptyByTab.get(index);
	const existing = existingId === undefined ? undefined : terminals.get(existingId);

	if (existing && existingId) {
		if (existing.attachedClient && existing.attachedClient !== clientKey) {
			const push: TerminalDetachedPush = { workspaceId, tabKey };
			pushToClient(existing.attachedClient, WS_CHANNELS.terminalDetached, push);
		}
		existing.attachedClient = clientKey;
		const resized =
			options.cols !== undefined && options.rows !== undefined
				? resizePtyIfChanged(existing.pty, existing.grid, {
						cols: options.cols,
						rows: options.rows,
					})
				: false;
		if (!resized) {
			nudgePtyRedraw(existing.pty, existing.grid, {
				isStillLive: () => terminals.get(existingId) === existing,
			});
		}
		const replay = existing.recorder.snapshot();
		existing.output.reset();
		return { id: existingId, created: false, ...(replay ? { replay } : {}) };
	}

	const { id, entry } = startTab(workspaceId, tabKey, clientKey, options);
	if (isNewTab) membershipChanged(workspaceId);
	const replay = entry.recorder.snapshot();
	return { id, created: true, ...(replay ? { replay } : {}) };
}

export function terminalCwds(
	id: string,
	caller: string,
): { workspaceId: string; cwds: () => Promise<string[]> } | null {
	const entry = attachedEntry(id, caller);
	if (!entry) return null;
	const { pid } = entry.pty;
	return { workspaceId: entry.workspaceId, cwds: () => workingDirectories(pid) };
}

export function listTerminals(workspaceId: string): TerminalTabInfo[] {
	return tabsFor(workspaceId).map(({ tabKey, title }) => {
		const sessionName = claudeTabs.name(tabIndex(workspaceId, tabKey));
		return { tabKey, title, ...(sessionName === undefined ? {} : { sessionName }) };
	});
}

function attachedEntry(id: string, caller: string): TerminalEntry | undefined {
	const entry = terminals.get(id);
	return entry?.attachedClient === caller ? entry : undefined;
}

function announceDisplaced(id: string, caller: string): void {
	const entry = terminals.get(id);
	if (!entry || entry.attachedClient === caller) return;
	const push: TerminalDetachedPush = { workspaceId: entry.workspaceId, tabKey: entry.tabKey };
	pushToClient(caller, WS_CHANNELS.terminalDetached, push);
}

export function writeTerminal(
	id: string,
	data: string,
	caller: string,
	admit?: (workspaceId: string) => void,
): string | null {
	assertTerminalData(data);
	const entry = attachedEntry(id, caller);
	if (!entry) {
		announceDisplaced(id, caller);
		return null;
	}
	admit?.(entry.workspaceId);
	entry.pty.write(data);
	return entry.workspaceId;
}

export function resizeTerminal(id: string, cols: number, rows: number, caller: string): void {
	assertTerminalGridDimension(cols);
	assertTerminalGridDimension(rows);
	const entry = attachedEntry(id, caller);
	if (!entry) {
		announceDisplaced(id, caller);
		return;
	}
	resizePtyIfChanged(entry.pty, entry.grid, { cols, rows });
}

function disposeTerminalEntry(id: string, entry: TerminalEntry): void {
	terminals.delete(id);
	ptyByTab.delete(tabIndex(entry.workspaceId, entry.tabKey));
	entry.output.dispose();
	entry.recorder.dispose();
	entry.pty.kill();
}

export interface CloseTabResult {
	closed: boolean;
	busy: boolean;
}

export function closeTerminalTab(
	workspaceId: string,
	tabKey: string,
	force = false,
): CloseTabResult {
	const tabs = tabsFor(workspaceId);
	const position = tabs.findIndex((tab) => tab.tabKey === tabKey);
	if (position === -1) return { closed: false, busy: false };

	const index = tabIndex(workspaceId, tabKey);
	const id = ptyByTab.get(index);
	const entry = id === undefined ? undefined : terminals.get(id);
	if (entry && !force && hasChildProcesses(entry.pty.pid)) return { closed: false, busy: true };

	tabs.splice(position, 1);
	pendingReplay.delete(index);
	if (entry && id) disposeTerminalEntry(id, entry);
	claudeTabs.forget(index);
	membershipChanged(workspaceId);
	return { closed: true, busy: false };
}

export function resumeClientTerminals(clientKey: string): void {
	for (const entry of terminals.values()) {
		if (entry.attachedClient === clientKey) entry.output.resume();
	}
	completions.resume(clientKey);
}

export function closeWorkspaceTerminals(workspaceId: string): void {
	const closing = tabsFor(workspaceId).map(({ tabKey }) => tabIndex(workspaceId, tabKey));
	for (const [id, entry] of terminals) {
		if (entry.workspaceId === workspaceId) disposeTerminalEntry(id, entry);
	}
	tabsByWorkspace.delete(workspaceId);
	for (const key of pendingReplay.keys()) {
		if (key.startsWith(`${workspaceId}${TAB_INDEX_SEP}`)) pendingReplay.delete(key);
	}
	claudeTabs.forget(...closing);
	membershipChanged(workspaceId);
}

export function closeAllTerminals(): void {
	for (const [id, entry] of terminals) disposeTerminalEntry(id, entry);
	completions.clear();
}

export function persistTerminalSessions(): void {
	const sessions: PersistedTerminalSessions = {};
	for (const [workspaceId, tabs] of tabsByWorkspace) {
		if (tabs.length === 0) continue;
		sessions[workspaceId] = tabs.map(({ tabKey, title }) => {
			const index = tabIndex(workspaceId, tabKey);
			const id = ptyByTab.get(index);
			const entry = id === undefined ? undefined : terminals.get(id);
			const recorded = entry ? entry.recorder.snapshot() : pendingReplay.get(index);
			return { tabKey, title, ...(recorded ? { recorded } : {}) };
		});
	}
	saveTerminalSessions(sessions);
}

export function reviveTerminalSessions(): void {
	for (const [workspaceId, tabs] of Object.entries(loadTerminalSessions())) {
		if (!Array.isArray(tabs)) continue;
		const restored: TabRecord[] = [];
		for (const tab of tabs.slice(0, MAX_TERMINAL_TABS_PER_WORKSPACE)) {
			if (!isValidTerminalTabKey(tab?.tabKey)) continue;
			const title = isValidTerminalTitle(tab.title) ? tab.title : "Terminal";
			restored.push({ tabKey: tab.tabKey, title });
			if (typeof tab.recorded === "string" && tab.recorded !== "") {
				pendingReplay.set(tabIndex(workspaceId, tab.tabKey), tab.recorded);
			}
		}
		if (restored.length > 0) tabsByWorkspace.set(workspaceId, restored);
	}
	claudeTabs.reset();
	const remembered = loadClaudeTabs();
	for (const [workspaceId, tabs] of tabsByWorkspace) {
		for (const { tabKey } of tabs) {
			const tab = remembered[workspaceId]?.[tabKey];
			if (isRememberedClaudeTab(tab)) claudeTabs.restore(tabIndex(workspaceId, tabKey), tab);
		}
	}
}

function isRememberedClaudeTab(tab: PersistedClaudeTab | undefined): tab is PersistedClaudeTab {
	return (
		isClaudeSessionId(tab?.sessionId) &&
		typeof tab?.cwd === "string" &&
		isAbsolute(tab.cwd) &&
		typeof tab.status === "string" &&
		(tab.name === undefined || typeof tab.name === "string") &&
		(tab.tmuxSession === undefined || isTmuxSessionName(tab.tmuxSession))
	);
}

export function startClaudeTabs(): void {
	if (process.platform !== "win32") claudeTabs.start();
}

export function settleClaudeTabs(): void {
	claudeTabs.settle();
}

export function clearTerminalClient(clientKey: string): void {
	completions.clearClient(clientKey);
}

export function resetTerminalState(): void {
	claudeTabs.reset();
	closeAllTerminals();
	terminals.clear();
	ptyByTab.clear();
	tabsByWorkspace.clear();
	pendingReplay.clear();
}
