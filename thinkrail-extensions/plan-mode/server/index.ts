import { defineServerExtension } from "@thinkrail/extension-api/server";
import {
	createExitPlanModeExtension,
	decisionText,
	EXIT_PLAN_MODE_TOOL_NAME,
	isPlanDecision,
} from "./exitPlanMode";

function describeResponse(_args: unknown, response: unknown): string | undefined {
	return isPlanDecision(response) ? decisionText(response) : undefined;
}

export default defineServerExtension({
	name: "plan-mode",
	title: "Plan mode",
	description:
		"Lets a chat in plan mode hand you its plan to approve before it edits anything (Shift+Tab in an empty composer).",
	extensions: [],
	sessionExtensions: (session) => [createExitPlanModeExtension(session)],
	interactiveTools: { [EXIT_PLAN_MODE_TOOL_NAME]: { describeResponse } },
});
