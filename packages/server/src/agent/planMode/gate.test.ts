import { describe, expect, test } from "bun:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { planModeAllows } from "./gate";
import { approvesPlan, PLAN_MODE_ENTRY, planModeOf } from "./state";

describe("planModeAllows", () => {
	test.each([
		["read", {}],
		["grep", {}],
		["spec_graph", {}],
		["todo_write", {}],
		["todo_add", {}],
		["ask_user_question", {}],
		["web_search", {}],
		["Agent", {}],
		["exit_plan_mode", {}],
		["read_mcp_resource", {}],
		["list_mcp_resources", {}],
		["bash", { command: "git status" }],
		["background_command", { action: "start", command: "rg TODO" }],
		["background_command", { action: "output", id: "1" }],
		["background_command", { action: "list" }],
	] as const)("allows %p %p", (toolName, input) => {
		expect(planModeAllows(toolName, input, () => false)).toBe(true);
	});

	test.each([
		["edit", {}],
		["write", {}],
		["request_review", {}],
		["resolve_comment", {}],
		["some_extension_tool", {}],
		["bash", { command: "rm -rf build" }],
		["bash", {}],
		["background_command", { action: "start", command: "bun run dev" }],
		["background_command", { action: "stop", id: "1" }],
		["mcp__github__create_issue", {}],
	] as const)("blocks %p %p", (toolName, input) => {
		expect(planModeAllows(toolName, input, () => false)).toBe(false);
	});

	test("allows an MCP tool only when it declares readOnlyHint", () => {
		expect(planModeAllows("mcp__github__list_issues", {}, () => true)).toBe(true);
		expect(planModeAllows("mcp__github__list_issues", {}, () => false)).toBe(false);
		expect(planModeAllows("edit", {}, () => true)).toBe(false);
	});
});

const custom = (customType: string, data: unknown) =>
	({
		type: "custom",
		id: customType,
		parentId: null,
		timestamp: "",
		customType,
		data,
	}) as SessionEntry;

describe("planModeOf", () => {
	test("is off without an entry and reads the latest entry", () => {
		expect(planModeOf([])).toBe(false);
		expect(planModeOf([custom(PLAN_MODE_ENTRY, { on: true })])).toBe(true);
		expect(
			planModeOf([
				custom(PLAN_MODE_ENTRY, { on: true }),
				custom("other", { on: false }),
				custom(PLAN_MODE_ENTRY, { on: false }),
			]),
		).toBe(false);
		expect(planModeOf([custom(PLAN_MODE_ENTRY, { on: "yes" })])).toBe(false);
	});
});

describe("approvesPlan", () => {
	test("is an approved response to exit_plan_mode only", () => {
		expect(approvesPlan("exit_plan_mode", { approved: true })).toBe(true);
		expect(approvesPlan("exit_plan_mode", { approved: true, feedback: "add tests" })).toBe(true);
		expect(approvesPlan("exit_plan_mode", { approved: false, feedback: "more" })).toBe(false);
		expect(approvesPlan("exit_plan_mode", null)).toBe(false);
		expect(approvesPlan("exit_plan_mode", { approved: true, feedback: 1 })).toBe(false);
		expect(approvesPlan("ask_user_question", { approved: true })).toBe(false);
	});
});
