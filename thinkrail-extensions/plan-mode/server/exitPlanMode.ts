import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { ExtensionSessionServices } from "@thinkrail/extension-api/server";
import { Type } from "typebox";

export const EXIT_PLAN_MODE_TOOL_NAME = "exit_plan_mode";

export interface PlanDecision {
	approved: boolean;
	feedback?: string;
}

export function isPlanDecision(value: unknown): value is PlanDecision {
	if (!value || typeof value !== "object") return false;
	const { approved, feedback } = value as Record<string, unknown>;
	return typeof approved === "boolean" && (feedback === undefined || typeof feedback === "string");
}

type ExitPlanModeDetails = PlanDecision | { kind: "ack" } | { cancelled: true };

export const PLAN_PENDING_TEXT =
	"The plan is waiting for the user's decision. This turn ends here; their reply arrives as the next user message. Plan mode stays on until they approve a plan.";
export const PLAN_STOPPED_TEXT = "Plan review cancelled because the run was stopped.";

export function decisionText({ approved, feedback }: PlanDecision): string {
	const notes = feedback?.trim();
	if (approved) {
		return `The user approved the plan. Plan mode is now off: edits and commands are allowed again. Record the plan as todos with todo_write, then implement it.${notes ? `\nThe user added: ${notes}` : ""}`;
	}
	return notes
		? `The user wants to keep planning — plan mode stays on. Their feedback: ${notes}\nRevise the plan and present it again with exit_plan_mode.`
		: "The user wants to keep planning — plan mode stays on. Ask what should change (ask_user_question), then present a revised plan with exit_plan_mode.";
}

const DESCRIPTION = `Present your implementation plan to the user for approval and leave plan mode. Call it only in plan mode, once you have explored enough to plan, with the complete plan in markdown: the goal, the changes file by file, and how you will verify them.

Calling this tool PAUSES EXECUTION until the user decides: the plan renders in the chat with "Approve & build" and "Keep planning" (with optional feedback). On approval plan mode turns off and you implement the plan in the same turn; on "Keep planning" you receive the feedback and stay in plan mode. If the user replies in chat instead, their reply arrives as the next user message. Call exit_plan_mode as the only tool in the assistant response.`;

const PROMPT_GUIDELINES = [
	"In plan mode, finish by calling exit_plan_mode with the complete plan in markdown instead of only describing the plan in a message.",
	"Call exit_plan_mode as the only tool in the assistant response; it waits for the user to approve or keep planning.",
];

const parameters = Type.Object({
	plan: Type.String({
		minLength: 1,
		description: "The complete plan in markdown: goal, file-by-file changes, and verification.",
	}),
});

const NON_EXECUTABLE_STOP_REASONS: ReadonlySet<unknown> = new Set(["error", "aborted", "length"]);

interface ContentBlockView {
	type?: unknown;
	name?: unknown;
	id?: unknown;
}

function isPlanCall(block: ContentBlockView | undefined): boolean {
	return block?.type === "toolCall" && block.name === EXIT_PLAN_MODE_TOOL_NAME;
}

function isolatePlanCall<M extends { role: string }>(message: M): M {
	const { content } = message as { content?: unknown };
	if (message.role !== "assistant" || !Array.isArray(content)) return message;
	const blocks = content as ContentBlockView[];
	const first = blocks.findIndex(isPlanCall);
	if (first < 0) return message;
	const kept = blocks.filter((block, index) => block?.type !== "toolCall" || index === first);
	return kept.length === blocks.length ? message : { ...message, content: kept };
}

function executablePlanCallIds(message: { role: string }): string[] {
	const { content, stopReason } = message as { content?: unknown; stopReason?: unknown };
	if (message.role !== "assistant" || !Array.isArray(content)) return [];
	if (NON_EXECUTABLE_STOP_REASONS.has(stopReason)) return [];
	return (content as ContentBlockView[]).flatMap((block) =>
		isPlanCall(block) && typeof block.id === "string" ? [block.id] : [],
	);
}

const text = (value: string) => [{ type: "text" as const, text: value }];

export function createExitPlanModeExtension(
	session: Pick<ExtensionSessionServices, "expectToolResponse" | "awaitToolResponse">,
): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		pi.on("message_end", (event) => {
			const message = isolatePlanCall(event.message);
			for (const toolCallId of executablePlanCallIds(message))
				session.expectToolResponse(toolCallId);
			return message === event.message ? undefined : { message };
		});
		pi.registerTool<typeof parameters, ExitPlanModeDetails>({
			name: EXIT_PLAN_MODE_TOOL_NAME,
			label: "Exit Plan Mode",
			description: DESCRIPTION,
			promptGuidelines: PROMPT_GUIDELINES,
			parameters,
			executionMode: "sequential",
			exposure: "model-only",
			async execute(toolCallId, _params, signal) {
				const response = await session.awaitToolResponse(toolCallId, signal);
				if (response.kind === "deferred") {
					return { content: text(PLAN_PENDING_TEXT), details: { kind: "ack" }, terminate: true };
				}
				if (response.kind === "abandoned") {
					return {
						content: text(PLAN_STOPPED_TEXT),
						details: { cancelled: true },
						terminate: true,
					};
				}
				if (!isPlanDecision(response.value)) throw new Error("Malformed exit_plan_mode response");
				return { content: text(decisionText(response.value)), details: response.value };
			},
		});
	};
}
