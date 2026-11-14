import { appendFileSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { ToolResponsePendingDetails } from "@thinkrail/contracts";
import {
	enterDefaultWorkspace,
	hideAuxiliaryWorkbench,
	openFixtureProject,
	openPersistedChat,
	openWorkspaceChat,
} from "./fixtures/app";
import { E2E_FIXTURE_REPO } from "./fixtures/paths";
import { seedWorkspaceSession } from "./fixtures/sessions";
import { E2eWire } from "./fixtures/wire";

const BASE_TS = 1_700_900_000_000;
const PLAN = "## Plan\n\n1. Add the gate.\n2. Wire the chip.";

async function hostPlanMode(
	page: Page,
	workspaceId: string,
	sessionId: string,
): Promise<boolean | undefined> {
	const wire = await E2eWire.connect(Number(new URL(page.url()).port));
	try {
		const sessions = await wire.request("session.list", { workspaceId });
		return sessions.find((session) => session.sessionId === sessionId)?.planMode;
	} finally {
		wire.close();
	}
}

async function hostPlanModeAnywhere(page: Page, sessionId: string): Promise<boolean | undefined> {
	const wire = await E2eWire.connect(Number(new URL(page.url()).port));
	try {
		for (const project of await wire.request("project.list", {})) {
			for (const workspace of await wire.request("workspace.list", { projectId: project.id })) {
				const sessions = await wire.request("session.list", { workspaceId: workspace.id });
				const found = sessions.find((session) => session.sessionId === sessionId);
				if (found) return found.planMode;
			}
		}
		return undefined;
	} finally {
		wire.close();
	}
}

async function expectSessionToContain(path: string, needle: string): Promise<void> {
	await expect
		.poll(() => readFileSync(path, "utf8").includes(needle), { timeout: 10_000 })
		.toBe(true);
}

test("the Plan chip and Shift+Tab in an empty composer toggle plan mode; a draft keeps Shift+Tab", async ({
	page,
}) => {
	const workspace = await openWorkspaceChat(page);
	const sessionId = await page
		.locator('[data-testid="editor-tab"][data-kind="chat"]')
		.first()
		.getAttribute("data-session-id");
	if (!sessionId) throw new Error("the chat tab carries no session id");
	const chip = page.getByTestId("composer-plan-mode");
	const input = page.getByTestId("chat-input");
	await expect(chip).toHaveAttribute("aria-pressed", "false");

	await chip.click();
	await expect(chip).toHaveAttribute("aria-pressed", "true");
	await expect(input).toHaveAttribute("placeholder", /Plan mode/);
	await expect.poll(() => hostPlanMode(page, workspace.id, sessionId)).toBe(true);

	// The chip's tooltip sits over the composer and Radix keeps it open while the pointer heads toward it;
	// move the pointer away the way a mouse does (in steps; a single jump never closes it) before clicking.
	await page.mouse.move(2, 2, { steps: 15 });
	await expect(page.getByRole("tooltip")).toHaveCount(0);
	await input.click();
	await expect(input).toHaveValue("");
	await page.keyboard.press("Shift+Tab");
	await expect(chip).toHaveAttribute("aria-pressed", "false");
	await expect(input).toBeFocused();
	await expect.poll(() => hostPlanMode(page, workspace.id, sessionId)).toBe(false);

	await page.keyboard.press("Shift+Tab");
	await expect(chip).toHaveAttribute("aria-pressed", "true");
	await expect(input).toBeFocused();

	await input.fill("a draft");
	await page.keyboard.press("Shift+Tab");
	await expect(chip).toHaveAttribute("aria-pressed", "true");
	await expect(input).not.toBeFocused();
	await expect(input).toHaveValue("a draft");

	await chip.click();
	await expect(chip).toHaveAttribute("aria-pressed", "false");
	await expect.poll(() => hostPlanMode(page, workspace.id, sessionId)).toBe(false);
	await input.fill("");
});

test("a pending exit_plan_mode card renders the plan, and Approve responds and leaves plan mode", async ({
	page,
}) => {
	await openFixtureProject(page);
	const ack: ToolResponsePendingDetails = { kind: "ack" };
	const session = seedWorkspaceSession(realpathSync(E2E_FIXTURE_REPO), {
		name: "plan mode approval",
		messages: [
			{ role: "user", text: "Plan the change.", timestamp: BASE_TS },
			{
				role: "assistant",
				content: [
					{ type: "toolCall", id: "plan-exit", name: "exit_plan_mode", arguments: { plan: PLAN } },
				],
				stopReason: "toolUse",
				timestamp: BASE_TS + 1_000,
			},
			{
				role: "toolResult",
				toolCallId: "plan-exit",
				toolName: "exit_plan_mode",
				content: [{ type: "text", text: "awaiting" }],
				details: ack,
				isError: false,
				timestamp: BASE_TS + 2_000,
			},
		],
	});
	appendFileSync(
		session.path,
		`${JSON.stringify({
			type: "custom",
			id: `${session.id}-plan-mode`,
			parentId: `${session.id}-m2`,
			timestamp: new Date(BASE_TS + 3_000).toISOString(),
			customType: "thinkrail-plan-mode",
			data: { on: true },
		})}\n`,
	);
	try {
		await enterDefaultWorkspace(page);
		await hideAuxiliaryWorkbench(page);
		await openPersistedChat(page, "plan mode approval");
		const chip = page.getByTestId("composer-plan-mode");
		await expect(chip).toHaveAttribute("aria-pressed", "true");

		const card = page.locator('[data-testid="exit-plan-mode"][data-tone="active"]');
		await expect(card).toBeVisible();
		await expect(card.getByTestId("exit-plan-mode-plan")).toContainText("Wire the chip.");
		await card.getByTestId("exit-plan-mode-feedback").fill("Keep it small.");
		await card.getByTestId("exit-plan-mode-approve").click();

		await expect(
			page.locator('[data-testid="exit-plan-mode"][data-tone="approved"]'),
		).toBeVisible();
		await expect(chip).toHaveAttribute("aria-pressed", "false");
		await expectSessionToContain(session.path, '"approved":true');
		await expectSessionToContain(session.path, '"feedback":"Keep it small."');
		await expectSessionToContain(session.path, '"data":{"on":false}');
	} finally {
		rmSync(session.path, { force: true });
	}
});

test("a new workspace's chat starts in plan mode when Plan is picked before its first message, and Shift+Tab in its empty prompt leaves it alone", async ({
	page,
}) => {
	await openFixtureProject(page);
	const dialog = page.getByTestId("new-workspace-dialog");
	await expect(async () => {
		if (!(await dialog.isVisible())) await page.getByTestId("add-workspace").first().click();
		await expect(dialog).toBeVisible({ timeout: 5_000 });
	}).toPass({ timeout: 30_000 });
	const pending = dialog.getByTestId("ws-plan-mode");
	const prompt = dialog.getByTestId("ws-prompt");
	await expect(pending).toHaveAttribute("aria-pressed", "false");
	await prompt.click();
	await expect(prompt).toHaveValue("");
	await page.keyboard.press("Shift+Tab");
	await expect(prompt).not.toBeFocused();
	await expect(pending).toHaveAttribute("aria-pressed", "false");
	await pending.focus();
	await page.keyboard.press("Enter");
	await expect(pending).toHaveAttribute("aria-pressed", "true");
	await expect(dialog.getByTestId("ws-plan-mode-status")).toHaveText("Plan mode on");
	await pending.click();
	await expect(pending).toHaveAttribute("aria-pressed", "false");
	await pending.click();
	await expect(pending).toHaveAttribute("aria-pressed", "true");

	await dialog.getByTestId("create-workspace").click();
	await expect(dialog).toBeHidden();
	const chatTab = page.locator('[data-testid="editor-tab"][data-kind="chat"]').first();
	await expect(chatTab).toBeVisible();
	const sessionId = await chatTab.getAttribute("data-session-id");
	if (!sessionId) throw new Error("the chat tab carries no session id");
	const chip = page.getByTestId("composer-plan-mode");
	await expect(chip).toHaveAttribute("aria-pressed", "true");
	await expect.poll(() => hostPlanModeAnywhere(page, sessionId)).toBe(true);

	await chip.click();
	await expect(page.getByTestId("composer-plan-mode-status")).toHaveText("Plan mode off");
	await expect.poll(() => hostPlanModeAnywhere(page, sessionId)).toBe(false);
});
