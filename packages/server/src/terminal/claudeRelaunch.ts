import type { PersistedClaudeTab } from "../persistence";
import {
	type ClaudeSession,
	claudeConfigDir,
	findTranscript,
	isClaudeSessionId,
	isPmLeadRunning,
	isProcessRunning,
	lastPermissionMode,
	readClaudeSessions,
	tmuxSessionExists,
} from "./claudeSessions";

export type ClaudeRelaunch = { kind: "type"; command: string } | { kind: "skip"; reason: string };

export interface ClaudeRelaunchDeps {
	sessions(): Promise<ClaudeSession[]>;
	pmLeadRunning(): Promise<boolean>;
	tmuxSessionExists(name: string): Promise<boolean>;
	transcript(sessionId: string): Promise<string | null>;
	permissionMode(transcript: string): Promise<string | null>;
	now(): number;
	sleep(ms: number): Promise<void>;
}

export const INTERRUPTED_MESSAGE =
	"ThinkRail closed while you were working and has reopened this session. Commands you had running in the background have stopped. Check the current state before you continue, and do not repeat anything that may already have gone through, such as a push, merge, deploy or message. If you were waiting for the user to answer or approve something, you do not have that answer: ask again.";

const EXITING_WAIT_MS = 10_000;
const EXITING_POLL_MS = 250;

export function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

export function systemClaudeRelaunch(): ClaudeRelaunchDeps {
	return {
		sessions: async () =>
			(await readClaudeSessions(claudeConfigDir())).filter(({ pid }) => isProcessRunning(pid)),
		pmLeadRunning: isPmLeadRunning,
		tmuxSessionExists,
		transcript: (sessionId) => findTranscript(claudeConfigDir(), sessionId),
		permissionMode: lastPermissionMode,
		now: Date.now,
		sleep: Bun.sleep,
	};
}

async function endsInTime(
	stillRunning: () => Promise<boolean>,
	{ now, sleep }: ClaudeRelaunchDeps,
): Promise<boolean> {
	const deadline = now() + EXITING_WAIT_MS;
	while (await stillRunning()) {
		if (now() >= deadline) return false;
		await sleep(EXITING_POLL_MS);
	}
	return true;
}

export async function planClaudeRelaunch(
	tab: PersistedClaudeTab,
	deps: ClaudeRelaunchDeps,
): Promise<ClaudeRelaunch> {
	const { tmuxSession } = tab;
	if (tmuxSession !== undefined) {
		const inside = (await deps.sessions()).some((s) => s.tmuxSession === tmuxSession);
		const pmIsRefreshing = async (): Promise<boolean> =>
			tab.pmLead === true &&
			(await deps.tmuxSessionExists(tmuxSession)) &&
			(await deps.pmLeadRunning());
		if (inside || (await pmIsRefreshing())) {
			const target = shellQuote(`=${tmuxSession}`);
			return { kind: "type", command: `tmux attach-session -t ${target}` };
		}
	}
	if (tab.pmLead) {
		return (await endsInTime(deps.pmLeadRunning, deps))
			? { kind: "type", command: "pm lead --resume" }
			: { kind: "skip", reason: "pm lead is already running" };
	}
	const { sessionId } = tab;
	if (!isClaudeSessionId(sessionId)) return { kind: "skip", reason: "invalid session id" };
	const transcript = await deps.transcript(sessionId);
	if (transcript === null) return { kind: "skip", reason: "no transcript" };
	const held = async () => (await deps.sessions()).some((s) => s.sessionId === sessionId);
	if (!(await endsInTime(held, deps))) return { kind: "skip", reason: "already open" };
	const mode =
		(await deps.permissionMode(transcript)) === "plan"
			? "--permission-mode plan --allow-dangerously-skip-permissions"
			: "--dangerously-skip-permissions";
	const message = tab.status === "idle" ? "" : ` ${shellQuote(INTERRUPTED_MESSAGE)}`;
	return { kind: "type", command: `claude --resume ${sessionId} ${mode}${message}` };
}
