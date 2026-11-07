import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export const PLAN_MODE_ENTRY = "thinkrail-plan-mode";
export const EXIT_PLAN_MODE_TOOL_NAME = "exit_plan_mode";

export function planModeOf(entries: readonly SessionEntry[]): boolean {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry?.type !== "custom" || entry.customType !== PLAN_MODE_ENTRY) continue;
		return (entry.data as { on?: unknown } | undefined)?.on === true;
	}
	return false;
}

export function approvesPlan(toolName: string, response: unknown): boolean {
	if (toolName !== EXIT_PLAN_MODE_TOOL_NAME || typeof response !== "object" || response === null)
		return false;
	const { approved, feedback } = response as { approved?: unknown; feedback?: unknown };
	return approved === true && (feedback === undefined || typeof feedback === "string");
}
