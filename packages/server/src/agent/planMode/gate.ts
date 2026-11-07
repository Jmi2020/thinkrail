import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { isSafeCommand } from "./safeCommands";
import { EXIT_PLAN_MODE_TOOL_NAME } from "./state";

export const PLAN_MODE_SECTION = "thinkrail-plan-mode";
export const PLAN_MODE_BLOCKED =
	"Plan mode is on — read-only. Present your plan with exit_plan_mode.";
const PLAN_MODE_BLOCKED_NO_EXIT = "Plan mode is on — read-only. Present your plan in your reply.";
const NOT_IN_PLAN_MODE =
	"Not in plan mode — this chat can already edit files and run commands; continue without exit_plan_mode.";

const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
	"read",
	"grep",
	"find",
	"ls",
	"spec_get",
	"spec_graph",
	"spec_grep",
	"ask_user_question",
	"visualize",
	"web_search",
	"fetch_content",
	"get_search_content",
	"get_subagent_result",
	"set_title",
	"list_mcp_resources",
	"list_mcp_resource_templates",
	"read_mcp_resource",
	"Agent",
	EXIT_PLAN_MODE_TOOL_NAME,
]);

export function planModeAllows(
	toolName: string,
	input: Record<string, unknown>,
	readOnlyHint: () => boolean,
): boolean {
	if (READ_ONLY_TOOLS.has(toolName) || toolName.startsWith("todo_")) return true;
	if (toolName.startsWith("mcp__")) return readOnlyHint();
	const command = typeof input.command === "string" ? input.command : "";
	if (toolName === "bash") return isSafeCommand(command);
	if (toolName === "background_command") {
		if (input.action === "list" || input.action === "output") return true;
		return input.action === "start" && isSafeCommand(command);
	}
	return false;
}

function planModeRule(activeTools: ReadonlySet<string>): string {
	return [
		"Plan mode is on: this chat is read-only until the user approves a plan.",
		"Explore and analyze only — read files, search, and run read-only commands (git status/diff/log, ls, rg, cat). Edits, file writes and state-changing commands are blocked.",
		...(activeTools.has("ask_user_question")
			? ["Ask clarifying questions with ask_user_question when a decision is needed."]
			: []),
		activeTools.has(EXIT_PLAN_MODE_TOOL_NAME)
			? "When the plan is ready, call exit_plan_mode with the complete plan in markdown. Do not start implementing until the user approves it."
			: "When the plan is ready, present it in your reply and stop; the user switches plan mode off to build it.",
	].join("\n");
}

export interface PlanModeGateOptions {
	isOn: (ctx: ExtensionContext) => boolean;
}

export function planModeGate({ isOn }: PlanModeGateOptions): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		pi.on("tool_call", (event, ctx) => {
			if (event.toolName === EXIT_PLAN_MODE_TOOL_NAME) {
				return isOn(ctx) ? undefined : { block: true, reason: NOT_IN_PLAN_MODE };
			}
			const readOnlyHint = () =>
				pi.getAllTools().find((tool) => tool.name === event.toolName)?.annotations?.readOnlyHint ===
				true;
			if (planModeAllows(event.toolName, event.input, readOnlyHint) || !isOn(ctx)) return undefined;
			const exitActive = pi.getActiveTools().includes(EXIT_PLAN_MODE_TOOL_NAME);
			return { block: true, reason: exitActive ? PLAN_MODE_BLOCKED : PLAN_MODE_BLOCKED_NO_EXIT };
		});
		pi.on("before_agent_start", (event, ctx) => {
			if (!isOn(ctx)) return;
			event.systemPromptOptions.sections[PLAN_MODE_SECTION] = planModeRule(
				new Set(pi.getActiveTools()),
			);
		});
	};
}
