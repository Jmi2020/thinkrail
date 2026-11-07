export interface PlanDecision {
	approved: boolean;
	feedback?: string;
}

function isPlanDecision(value: unknown): value is PlanDecision {
	if (!value || typeof value !== "object") return false;
	const { approved, feedback } = value as Record<string, unknown>;
	return typeof approved === "boolean" && (feedback === undefined || typeof feedback === "string");
}

export function readPlanDecision(raw: unknown): PlanDecision | null {
	const details =
		raw && typeof raw === "object" ? (raw as { details?: unknown }).details : undefined;
	if (isPlanDecision(details)) return details;
	return isPlanDecision(raw) ? raw : null;
}
