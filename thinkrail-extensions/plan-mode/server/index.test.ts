import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ExtensionSessionServices, ToolResponse } from "@thinkrail/extension-api/server";
import { PLAN_PENDING_TEXT, PLAN_STOPPED_TEXT } from "./exitPlanMode";
import planMode from "./index";

interface CapturedTool {
	name: string;
	description: string;
	promptGuidelines?: string[];
	execute: (
		id: string,
		params: unknown,
		signal: AbortSignal | undefined,
	) => Promise<{ content: { text: string }[]; details: unknown; terminate?: boolean }>;
}

type MessageEndHandler = (event: { message: unknown }) => { message: unknown } | undefined;

function compose(
	respond: (toolCallId: string, signal: AbortSignal | undefined) => Promise<ToolResponse>,
	expectToolResponse: (toolCallId: string) => void = () => {},
) {
	const session: ExtensionSessionServices = {
		expectToolResponse,
		awaitToolResponse: respond,
		setting: () => {
			throw new Error("plan-mode declares no settings");
		},
		workspaceFiles: {
			check: async () => {},
			checkArtifacts: async (paths) => paths.map((path) => ({ path })),
			ensureArtifactsDir: async () => {},
			scratchDir: "",
			artifactsDir: "",
		},
	};
	const factories = planMode.sessionExtensions?.(session) ?? [];
	let tool: CapturedTool | undefined;
	const handlers = new Map<string, MessageEndHandler>();
	const pi = {
		registerTool: (definition: CapturedTool) => {
			tool = definition;
		},
		on: (event: string, handler: MessageEndHandler) => {
			handlers.set(event, handler);
		},
	} as unknown as ExtensionAPI;
	for (const factory of factories) factory(pi);
	if (!tool) throw new Error("the session factories registered no tool");
	return { tool, handlers };
}

const text = (result: { content: { text: string }[] }) =>
	result.content.map((block) => block.text).join("");
const run = (response: ToolResponse) =>
	compose(async () => response).tool.execute("plan-1", { plan: "## Plan" }, undefined);

describe("the plan-mode server half", () => {
	test("is a session-only extension that registers exit_plan_mode as an interactive tool", () => {
		expect(planMode.name).toBe("plan-mode");
		expect(planMode.extensions).toEqual([]);
		expect(Object.keys(planMode.interactiveTools ?? {})).toEqual(["exit_plan_mode"]);
		const { tool } = compose(async () => ({ kind: "deferred" }));
		expect(tool.name).toBe("exit_plan_mode");
		expect(tool.description).toContain("PAUSES EXECUTION");
		expect(tool.promptGuidelines?.length).toBe(2);
	});

	test("an approval tells the agent to record todos and build, keeping the response as details", async () => {
		const decision = { approved: true, feedback: "Keep it small." };
		const result = await run({ kind: "response", value: decision });
		expect(result.details).toEqual(decision);
		expect(text(result)).toContain("Plan mode is now off");
		expect(text(result)).toContain("todo_write");
		expect(text(result)).toContain("Keep it small.");
		expect(result.terminate).toBeUndefined();
	});

	test("keep planning returns the feedback, or asks what to change without one", async () => {
		const withFeedback = await run({
			kind: "response",
			value: { approved: false, feedback: "Split step one." },
		});
		expect(text(withFeedback)).toContain("plan mode stays on");
		expect(text(withFeedback)).toContain("Split step one.");
		const bare = await run({ kind: "response", value: { approved: false } });
		expect(text(bare)).toContain("ask_user_question");
	});

	test("a deferral is the host's pending marker and a stop ends the turn", async () => {
		const deferred = await run({ kind: "deferred" });
		expect(deferred).toMatchObject({ details: { kind: "ack" }, terminate: true });
		expect(text(deferred)).toBe(PLAN_PENDING_TEXT);
		const abandoned = await run({ kind: "abandoned" });
		expect(abandoned).toMatchObject({ details: { cancelled: true }, terminate: true });
		expect(text(abandoned)).toBe(PLAN_STOPPED_TEXT);
	});

	test("rejects a malformed response", async () => {
		await expect(run({ kind: "response", value: { approve: "yes" } })).rejects.toThrow(
			"Malformed exit_plan_mode response",
		);
	});

	test("a late response reads like a live one", async () => {
		const describe = planMode.interactiveTools?.exit_plan_mode?.describeResponse;
		const decision = { approved: true };
		expect(describe?.({ plan: "## Plan" }, decision)).toBe(
			text(await run({ kind: "response", value: decision })),
		);
		expect(describe?.({ plan: "## Plan" }, { picked: true })).toBeUndefined();
	});

	test("keeps only the first plan call of a message and announces it", () => {
		const announced: string[] = [];
		const { handlers } = compose(
			async () => ({ kind: "deferred" }),
			(toolCallId) => announced.push(toolCallId),
		);
		const message = {
			role: "assistant",
			stopReason: "toolUse",
			content: [
				{ type: "text", text: "Here is the plan." },
				{ type: "toolCall", id: "read-1", name: "read", arguments: {} },
				{ type: "toolCall", id: "plan-1", name: "exit_plan_mode", arguments: {} },
				{ type: "toolCall", id: "plan-2", name: "exit_plan_mode", arguments: {} },
			],
		};
		const replaced = handlers.get("message_end")?.({ message });
		expect(announced).toEqual(["plan-1"]);
		expect(replaced?.message).toEqual({
			...message,
			content: [message.content[0], message.content[2]],
		});
		expect(
			handlers.get("message_end")?.({ message: { ...message, stopReason: "length" } }),
		).toEqual({
			message: {
				...message,
				stopReason: "length",
				content: [message.content[0], message.content[2]],
			},
		});
		expect(announced).toEqual(["plan-1"]);
		const plain = { role: "assistant", content: [{ type: "text", text: "hi" }] };
		expect(handlers.get("message_end")?.({ message: plain })).toBeUndefined();
	});
});
