import type { PersistedClaudeTab } from "../persistence";
import type { ClaudeRelaunch } from "./claudeRelaunch";
import type { ClaudeProbe } from "./claudeSessions";

export interface ClaudeTabHost {
	shells(): ReadonlyMap<string, number>;
	focusReportingOn(index: string): boolean;
	open(index: string): void;
	renamed(index: string): void;
	save(tabs: ReadonlyMap<string, PersistedClaudeTab>): void;
	probe(
		shells: ReadonlyMap<string, number>,
		current: ReadonlyMap<string, string>,
	): Promise<ClaudeProbe | null>;
	plan(tab: PersistedClaudeTab): Promise<ClaudeRelaunch>;
	isRunning(pid: number): boolean;
	failed(error: unknown): void;
	watch(onSessionsChanged: () => void): () => void;
	now(): number;
	sleep(ms: number): Promise<void>;
}

export interface ReturningShell {
	ready: Promise<void>;
	type(command: string): void;
}

export interface ClaudeTabTracker {
	restore(index: string, tab: PersistedClaudeTab): void;
	start(): void;
	settle(): void;
	observe(): Promise<void>;
	returning(index: string): PersistedClaudeTab | undefined;
	relaunch(index: string, shell: ReturningShell): Promise<void>;
	name(index: string): string | undefined;
	forget(...indexes: string[]): void;
	reset(): void;
}

type Entry =
	| { phase: "returning"; tab: PersistedClaudeTab; attempted: boolean }
	| { phase: "killed"; tab: PersistedClaudeTab }
	| {
			phase: "live";
			tab: PersistedClaudeTab;
			pid: number;
			launcher: number | undefined;
			missing: { since: number; killed: boolean } | null;
	  };

type LiveEntry = Extract<Entry, { phase: "live" }>;

const OBSERVE_MS = 2_000;
const CLOSED_AFTER_MS = 1_000;
const PM_REFRESH_MS = 30_000;
const NEXT_TAB_AFTER_MS = 20_000;
const NEXT_TAB_POLL_MS = 250;

export function createClaudeTabTracker(host: ClaudeTabHost): ClaudeTabTracker {
	const entries = new Map<string, Entry>();
	let run = 0;
	let settled = false;
	let unwatch = () => {};
	let observing: Promise<void> | null = null;
	let observeAgain = false;

	const save = (): void => {
		host.save(new Map([...entries].map(([index, { tab }]) => [index, tab])));
	};

	const drop = (indexes: readonly string[]): void => {
		const dropped = indexes.filter((index) => entries.delete(index));
		if (dropped.length === 0) return;
		save();
		for (const index of dropped) host.renamed(index);
	};

	const stopWatching = (): void => {
		run += 1;
		unwatch();
		unwatch = () => {};
	};

	const isWithinGrace = ({ launcher, missing }: LiveEntry): boolean => {
		const refreshing = launcher !== undefined && host.isRunning(launcher);
		const grace = refreshing ? PM_REFRESH_MS : CLOSED_AFTER_MS;
		return missing === null || host.now() - missing.since < grace;
	};

	const stillThere = (index: string, entry: LiveEntry): boolean => {
		const { missing } = entry;
		if (!missing || isWithinGrace(entry)) return true;
		if (!missing.killed || !host.focusReportingOn(index)) return false;
		entries.set(index, { phase: "killed", tab: entry.tab });
		return true;
	};

	const observeOnce = async (): Promise<void> => {
		if (settled) return;
		const current = run;
		const shells = host.shells();
		const ids = new Map([...entries].map(([index, { tab }]) => [index, tab.sessionId]));
		const probe = await host.probe(shells, ids);
		if (!probe || settled || run !== current) return;

		const open = host.shells();
		const renamed: string[] = [];
		let changed = false;
		const live = new Set<string>();
		for (const [index, { pid, tab, launcher }] of probe.matched) {
			if (open.get(index) !== shells.get(index)) continue;
			live.add(tab.sessionId);
			const before = entries.get(index)?.tab;
			entries.set(index, { phase: "live", tab, pid, launcher, missing: null });
			if (!Bun.deepEquals(before, tab)) changed = true;
			if (before?.name !== tab.name) renamed.push(index);
		}

		const gone: string[] = [];
		for (const [index, entry] of entries) {
			if (probe.matched.has(index)) continue;
			if (entry.phase !== "live") {
				if (live.has(entry.tab.sessionId)) gone.push(index);
				continue;
			}
			entry.missing ??= {
				since: host.now(),
				killed:
					!probe.running(entry.pid) &&
					entry.tab.tmuxSession === undefined &&
					host.focusReportingOn(index),
			};
			if (!stillThere(index, entry)) gone.push(index);
		}
		if (changed) save();
		for (const index of renamed) host.renamed(index);
		drop(gone);
	};

	const observe = (): Promise<void> => {
		if (observing) {
			observeAgain = true;
			return observing;
		}
		const rounds = async (): Promise<void> => {
			do {
				observeAgain = false;
				try {
					await observeOnce();
				} catch (error) {
					host.failed(error);
				}
			} while (observeAgain);
		};
		observing = rounds().finally(() => {
			observing = null;
		});
		return observing;
	};

	const keepObserving = async (current: number): Promise<void> => {
		while (run === current) {
			await observe();
			const unsure = [...entries.values()].some((e) => e.phase === "live" && e.missing);
			await host.sleep(unsure ? CLOSED_AFTER_MS : OBSERVE_MS);
		}
	};

	const openReturning = async (current: number): Promise<void> => {
		const isReturning = (index: string) => entries.get(index)?.phase === "returning";
		for (const index of [...entries.keys()]) {
			if (run !== current) return;
			if (!isReturning(index)) continue;
			try {
				host.open(index);
			} catch (error) {
				host.failed(error);
				continue;
			}
			const deadline = host.now() + NEXT_TAB_AFTER_MS;
			while (run === current && isReturning(index) && host.now() < deadline) {
				await host.sleep(NEXT_TAB_POLL_MS);
			}
		}
	};

	return {
		restore(index, tab) {
			for (const { tab: other } of entries.values()) {
				if (other.sessionId === tab.sessionId || (other.pmLead && tab.pmLead)) return;
			}
			entries.set(index, { phase: "returning", tab, attempted: false });
		},
		start() {
			stopWatching();
			settled = false;
			const current = run;
			unwatch = host.watch(() => void observe());
			void keepObserving(current);
			void openReturning(current);
		},
		settle() {
			if (settled) return;
			stopWatching();
			settled = true;
			const closed = [...entries].filter(
				([, entry]) =>
					entry.phase === "live" &&
					entry.missing !== null &&
					!entry.missing.killed &&
					!isWithinGrace(entry),
			);
			drop(closed.map(([index]) => index));
		},
		observe,
		returning(index) {
			const entry = entries.get(index);
			return entry?.phase === "returning" && !entry.attempted ? entry.tab : undefined;
		},
		async relaunch(index, shell) {
			const entry = entries.get(index);
			if (settled || entry?.phase !== "returning" || entry.attempted) return;
			entry.attempted = true;
			try {
				const [plan] = await Promise.all([host.plan(entry.tab), shell.ready]);
				if (settled || entries.get(index) !== entry) return;
				if (plan.kind === "skip") drop([index]);
				else shell.type(plan.command);
			} catch (error) {
				host.failed(error);
			}
		},
		name: (index) => entries.get(index)?.tab.name,
		forget: (...indexes) => drop(indexes),
		reset() {
			stopWatching();
			settled = false;
			entries.clear();
		},
	};
}
