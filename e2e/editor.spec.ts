import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type Locator, type Page, test, type WebSocketRoute } from "@playwright/test";
import {
	createWorkspaceViaDialog,
	dispatchDrag,
	installNativeFileDropShell,
	openFixtureProject,
	openWorkspaceMenu,
	pushNativeFileDropOn,
	revealFirstProjectWorkspaces,
	revealWorkbenchTool,
	worktreeRows,
} from "./fixtures/app";
import { E2E_DATA_DIR } from "./fixtures/paths";
import { asciiPdf, lfsPointer } from "./fixtures/repo";

test("opens a file in a center Monaco tab, focuses on re-open, and closes", async ({ page }) => {
	await openFixtureProject(page);

	await createWorkspaceViaDialog(page);
	const chatTab = page.locator('[data-testid="editor-tab"][data-kind="chat"]');
	await chatTab.hover();
	await chatTab.getByTestId("editor-tab-close").click();
	await expect(chatTab).toHaveCount(0);
	await revealWorkbenchTool(page, "files");
	const readme = page.getByTestId("file-node").filter({ hasText: "README.md" });
	await expect(readme).toBeVisible();

	await readme.dblclick();
	await expect(page.getByTestId("editor-tab").filter({ hasText: "README.md" })).toBeVisible();
	await expect(page.getByTestId("markdown-preview")).toContainText("sample-project");
	await expect(page.getByTestId("view-toggle-markdown")).toHaveAttribute("data-active", "true");

	await page.getByTestId("view-toggle-code").click();
	await expect(page.getByTestId("markdown-preview")).toHaveCount(0);
	await expect(page.getByTestId("editor-pane")).toContainText("# sample-project");
	await page.getByTestId("view-toggle-markdown").click();
	await expect(page.getByTestId("markdown-preview")).toContainText("sample-project");

	await readme.dblclick();
	await expect(page.getByTestId("editor-tab")).toHaveCount(1);

	const tab = page.getByTestId("editor-tab");
	await tab.hover();
	await tab.getByTestId("editor-tab-close").click();
	await expect(page.getByTestId("editor-tab")).toHaveCount(0);
	await expect(page.getByTestId("workspace-ready")).toContainText("Workspace ready");
	await expect(page.getByTestId("workspace-ready")).toContainText(
		"Files, chats, changes, and terminals are scoped to this workspace",
	);
});

test("hides YAML frontmatter in the rendered view but shows it in source", async ({ page }) => {
	await openFixtureProject(page);
	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	const spec = page.getByTestId("file-node").filter({ hasText: "SPEC.md" });
	await expect(spec).toBeVisible();
	await spec.dblclick();

	const preview = page.getByTestId("markdown-preview");
	await expect(preview).toContainText("Goal");
	await expect(preview).not.toContainText("goal-and-requirements");
	await expect(preview).not.toContainText("id: sample-root");

	await page.getByTestId("view-toggle-code").click();
	await expect(page.getByTestId("markdown-preview")).toHaveCount(0);
	await expect(page.getByTestId("editor-pane")).toContainText("id: sample-root");
});

test("opens a non-markdown file straight to Monaco with no rendered-view toggle", async ({
	page,
}) => {
	await openFixtureProject(page);
	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	const notes = page.getByTestId("file-node").filter({ hasText: "notes.txt" });
	await expect(notes).toBeVisible();
	await notes.dblclick();

	await expect(page.getByTestId("editor-tab").filter({ hasText: "notes.txt" })).toBeVisible();
	await expect(page.getByTestId("editor-pane")).toContainText("plain-text-fixture");
	await expect(
		page.getByTestId("resource-view-toggle").locator("[data-testid^='view-toggle-']"),
	).toHaveCount(0);
	await expect(page.getByTestId("markdown-preview")).toHaveCount(0);
});

test("opens JSON with Tree and Source candidates, defaulting to Tree", async ({ page }) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "sample.json" }).dblclick();
	await expect(page.getByTestId("view-toggle-json")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("view-toggle-code")).toBeVisible();
	await expect(page.getByTestId("json-view")).toContainText("sample-project");
	await expect(page.getByTestId("json-dialect")).toHaveCount(0);

	const jsonPath = join(workspace.worktreePath, "sample.json");
	writeFileSync(jsonPath, '{\n  // a note\n  "project": "sample-project",\n}\n');
	await expect(page.getByTestId("json-dialect")).toContainText("Parsed as JSONC");
	await expect(page.getByTestId("json-view")).toContainText("sample-project");

	writeFileSync(jsonPath, "{ not json");
	await expect(page.getByTestId("json-invalid")).toContainText("Not valid JSON");
	await page.getByTestId("view-toggle-code").click();
	await expect(page.locator(".monaco-editor").first()).toBeVisible();
});

test("opens CSV with Table and Source candidates, defaulting to Table", async ({ page }) => {
	await openFixtureProject(page);
	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "sample.csv" }).dblclick();
	await expect(page.getByTestId("view-toggle-csv")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("view-toggle-code")).toBeVisible();
	await expect(page.getByTestId("csv-view")).toContainText("Table");
});

test("selects a large CSV range without replacing the editor with an error", async ({ page }) => {
	test.setTimeout(90_000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	writeFileSync(
		join(workspace.worktreePath, "large-selection.csv"),
		`id,name\n${Array.from({ length: 200_000 }, (_, i) => `${i},item-${i}`).join("\n")}`,
	);
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "large-selection.csv" }).dblclick();
	const csv = page.getByTestId("csv-view");
	await expect(csv).toBeVisible();
	await csv.getByRole("button", { name: "name", exact: true }).click();
	await csv.locator("[data-virtuoso-scroller]").evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	await csv
		.getByRole("button", { name: "item-199999", exact: true })
		.click({ modifiers: ["Shift"] });
	await expect(csv).toBeVisible();
	expect(errors).toEqual([]);
	await expect(
		csv.getByRole("button", { name: "item-199999", exact: true }).locator(".."),
	).toHaveClass(/outline-primary/);
});

test("opens a notebook with Notebook and Source candidates", async ({ page }) => {
	await openFixtureProject(page);
	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "sample.ipynb" }).dblclick();
	await expect(page.getByTestId("view-toggle-notebook")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("view-toggle-code")).toBeVisible();
	await expect(page.getByTestId("notebook-view")).toContainText("Notebook fixture");
	await expect(page.getByTestId("notebook-view")).toContainText("notebook-output");
	const cellImage = page.getByTestId("notebook-view").locator('img[alt="fixture-logo"]');
	await expect(cellImage).toHaveAttribute("src", /\/files\/[^/]+\/logo\.png$/);
	await expect
		.poll(() => cellImage.evaluate((el: HTMLImageElement) => el.naturalWidth))
		.toBeGreaterThan(0);
});

test("opens an HTML preview with active content disabled", async ({ page }) => {
	await openFixtureProject(page);
	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "sample.html" }).dblclick();
	await expect(page.getByTestId("view-toggle-html")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("view-toggle-code")).toBeVisible();
	await expect(page.getByTestId("html-disabled-notice")).toContainText(
		"Scripts and external resources are disabled",
	);
});

test("opens an uncompressed PDF in the PDF renderer and its change in the PDF diff", async ({
	page,
}) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "RENDERERS.pdf" }).dblclick();
	await expect(page.getByTestId("view-toggle-pdf")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("view-toggle-binary")).toBeVisible();
	const firstPage = page.getByTestId("pdf-view").locator("canvas").first();
	await expect(firstPage).toBeVisible();
	await expect
		.poll(() =>
			firstPage.evaluate((element) => {
				const canvas = element as HTMLCanvasElement;
				const pixels = canvas
					.getContext("2d")
					?.getImageData(0, 0, canvas.width, canvas.height).data;
				if (!pixels) return 0;
				let drawn = 0;
				for (let index = 0; index < pixels.length; index += 4) {
					if ((pixels[index] ?? 255) < 240) drawn += 1;
				}
				return drawn;
			}),
		)
		.toBeGreaterThan(100);

	writeFileSync(join(workspace.worktreePath, "RENDERERS.pdf"), asciiPdf("CHANGED PDF FIXTURE"));
	await revealWorkbenchTool(page, "changes");
	await page.getByTestId("change-item").filter({ hasText: "RENDERERS.pdf" }).dblclick();
	await expect(page.getByTestId("pdf-diff")).toBeVisible();
	await expect(page.getByTestId("pdf-diff-page")).toHaveCount(1);
});

test("a Git LFS pointer shows as a card in the view and per side in the diff, with Source one toggle away", async ({
	page,
}) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "LFS-ASSET.png" }).dblclick();
	await expect(page.getByTestId("view-toggle-lfs")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("lfs-pointer")).toContainText("Stored in Git LFS");
	await expect(page.getByTestId("lfs-pointer-size")).toHaveText("12 KB");
	await page.getByTestId("view-toggle-code").click();
	await expect(page.getByTestId("editor-pane")).toContainText("oid sha256:4d7a");

	writeFileSync(join(workspace.worktreePath, "LFS-ASSET.png"), lfsPointer("beef", 4_000_000));
	await revealWorkbenchTool(page, "changes");
	await page.getByTestId("change-item").filter({ hasText: "LFS-ASSET.png" }).dblclick();
	await expect(page.getByTestId("lfs-diff")).toBeVisible();
	await expect(page.getByTestId("lfs-pointer-original-size")).toHaveText("12 KB");
	await expect(page.getByTestId("lfs-pointer-modified-size")).toHaveText("3.8 MB");
});

test("renders a PNG and opens its changed version in the 2-up image diff", async ({ page }) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "RENDERERS.png" }).dblclick();
	await expect(page.getByTestId("view-toggle-image")).toHaveAttribute("data-active", "true");
	await expect(page.getByTestId("image-resource")).toBeVisible();

	const imagePath = join(workspace.worktreePath, "RENDERERS.png");
	writeFileSync(imagePath, Buffer.concat([readFileSync(imagePath), Buffer.from("changed")]));
	await revealWorkbenchTool(page, "changes");
	await page.getByTestId("change-item").filter({ hasText: "RENDERERS.png" }).dblclick();
	await expect(page.getByTestId("image-diff-mode")).toBeVisible();
	await expect(page.getByTestId("image-diff-2-up")).toHaveAttribute("data-active", "true");
});

const longSource = (label: string) =>
	`${Array.from({ length: 400 }, (_, index) => `export const ${label}${index} = ${index};`).join("\n")}\n`;

function visibleEditor(page: Page) {
	return page.locator('[data-testid="editor-pane"]:visible .monaco-editor');
}

type Box = { x: number; y: number; width: number; height: number };

// Monaco replaces a line's element once or twice right after a file opens, so a single box read can land
// on a detached element and come back null. Poll until two consecutive reads agree.
async function settledBox(locator: Locator): Promise<Box> {
	const state: { previous: Box | null; settled: Box | null } = { previous: null, settled: null };
	await expect
		.poll(async () => {
			const box = await locator.boundingBox();
			const { previous } = state;
			state.previous = box;
			if (
				box === null ||
				previous === null ||
				box.x !== previous.x ||
				box.y !== previous.y ||
				box.width !== previous.width ||
				box.height !== previous.height
			) {
				return false;
			}
			state.settled = box;
			return true;
		})
		.toBe(true);
	if (state.settled === null) throw new Error("no settled box");
	return state.settled;
}

async function firstVisibleLine(page: Page) {
	return visibleEditor(page)
		.locator(".margin-view-overlays .line-numbers")
		.evaluateAll((nodes) => {
			const rows = nodes.map((node) => ({
				line: Number(node.textContent),
				top: node.parentElement?.getBoundingClientRect().top ?? 0,
			}));
			rows.sort((a, b) => a.top - b.top);
			return rows[0]?.line ?? 0;
		});
}

test("Monaco restores scroll across a tab switch", async ({ page }) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	writeFileSync(join(workspace.worktreePath, "long.ts"), longSource("row"));
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "long.ts" }).dblclick();
	await expect(visibleEditor(page)).toContainText("row0");
	await visibleEditor(page).getByText("export const row2 = 2;", { exact: true }).click();
	for (let step = 0; step < 4; step += 1) await page.keyboard.press("PageDown");
	let scrolledTo = 0;
	await expect
		.poll(async () => {
			const before = scrolledTo;
			scrolledTo = await firstVisibleLine(page);
			return scrolledTo > 50 && scrolledTo === before;
		})
		.toBe(true);

	await page.getByTestId("file-node").filter({ hasText: "notes.txt" }).dblclick();
	await expect(visibleEditor(page)).toContainText("plain-text-fixture");
	await page.getByTestId("editor-tab").filter({ hasText: "long.ts" }).click();
	await expect(visibleEditor(page)).toContainText(`row${scrolledTo - 1} `);
	expect(await firstVisibleLine(page)).toBe(scrolledTo);
});

test("closing and reopening a file tab mounts exactly one Monaco editor without page errors", async ({
	page,
}) => {
	const pageErrors: string[] = [];
	page.on("pageerror", (error) => pageErrors.push(error.message));
	await openFixtureProject(page);
	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");
	const notes = page.getByTestId("file-node").filter({ hasText: "notes.txt" });

	await notes.dblclick();
	await expect(visibleEditor(page)).toContainText("plain-text-fixture");
	const tab = page.getByTestId("editor-tab").filter({ hasText: "notes.txt" });
	await tab.hover();
	await tab.getByTestId("editor-tab-close").click();
	await expect(tab).toHaveCount(0);
	await expect(page.locator(".monaco-editor")).toHaveCount(0);

	await notes.dblclick();
	await expect(visibleEditor(page)).toContainText("plain-text-fixture");
	await expect(page.locator(".monaco-editor")).toHaveCount(1);
	expect(pageErrors).toEqual([]);
});

test("an on-disk change updates the open Monaco editor in place", async ({ page }) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	const path = join(workspace.worktreePath, "live.ts");
	writeFileSync(path, "export const before = 1;\n");
	await revealWorkbenchTool(page, "files");

	await page.getByTestId("file-node").filter({ hasText: "live.ts" }).dblclick();
	await expect(visibleEditor(page)).toContainText("before");
	await visibleEditor(page).evaluate((node) => {
		node.setAttribute("data-e2e-mount", "first");
	});

	writeFileSync(path, "export const after = 2;\n");
	await expect(visibleEditor(page)).toContainText("after", { timeout: 10_000 });
	await expect(visibleEditor(page)).not.toContainText("before");
	await expect(visibleEditor(page)).toHaveAttribute("data-e2e-mount", "first");
});

async function openEditableFile(page: Page, content: string) {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	const path = join(workspace.worktreePath, "edit.ts");
	writeFileSync(path, content);
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "edit.ts" }).dblclick();
	await expect(visibleEditor(page)).toContainText(content.trim());
	return { path, tab: page.getByTestId("editor-tab").filter({ hasText: "edit.ts" }) };
}

async function pressEditorShortcut(page: Page, key: string) {
	// Monaco picks Cmd vs Ctrl from the user agent, which the Desktop Chrome device pins to Windows.
	const apple = await page.evaluate(() => navigator.userAgent.includes("Macintosh"));
	await page.keyboard.press(`${apple ? "Meta" : "Control"}+${key}`);
}

async function typeAtLineEnd(page: Page, line: string, text: string) {
	await visibleEditor(page).getByText(line, { exact: true }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(text);
}

test("typing marks a previewed file dirty and keeps it; Mod+S writes the disk and says Saved", async ({
	page,
}) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	const path = join(workspace.worktreePath, "edit.ts");
	writeFileSync(path, "export const value = 1;\n");
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "edit.ts" }).click();
	const tab = page.getByTestId("editor-tab").filter({ hasText: "edit.ts" });
	await expect(tab).toHaveAttribute("data-preview", "true");
	await expect(page.getByTestId("file-save")).toBeDisabled();

	await typeAtLineEnd(page, "export const value = 1;", " // edited");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await expect(tab).toHaveAttribute("data-preview", "false");
	await expect(page.getByTestId("file-save")).toBeEnabled();

	await pressEditorShortcut(page, "s");
	await expect(page.getByTestId("toast").filter({ hasText: "Saved edit.ts" })).toBeVisible();
	expect(readFileSync(path, "utf8")).toBe("export const value = 1; // edited\n");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	await expect(page.getByTestId("file-save")).toBeDisabled();
});

test("undo back to the saved text clears the dot, and the Save button saves a draft kept across a tab switch", async ({
	page,
}) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");

	await typeAtLineEnd(page, "export const value = 1;", "!");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await pressEditorShortcut(page, "z");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	await expect(visibleEditor(page)).toContainText("export const value = 1;");

	await typeAtLineEnd(page, "export const value = 1;", " // kept");
	await page.getByTestId("file-node").filter({ hasText: "notes.txt" }).dblclick();
	await expect(visibleEditor(page)).toContainText("plain-text-fixture");
	await tab.click();
	await expect(visibleEditor(page)).toContainText("export const value = 1; // kept");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	await page.getByTestId("file-save").click();
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 1; // kept\n");

	await visibleEditor(page).getByText("export const value = 1; // kept", { exact: true }).click();
	await pressEditorShortcut(page, "z");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await expect(visibleEditor(page)).not.toContainText("// kept");
});

test("closing a dirty file tab asks before discarding the draft", async ({ page }) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // draft");

	await tab.hover();
	await tab.getByTestId("editor-tab-close").click();
	const dialog = page.getByTestId("confirm-dialog");
	await expect(dialog).toContainText("Discard unsaved changes?");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toHaveCount(0);
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	await tab.getByRole("tab").focus();
	await page.keyboard.press("Delete");
	await expect(dialog).toBeVisible();
	await page.getByTestId("file-close-discard").click();
	await expect(tab).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 1;\n");

	await page.getByTestId("file-node").filter({ hasText: "edit.ts" }).dblclick();
	await expect(visibleEditor(page)).toContainText("export const value = 1;");
	await expect(visibleEditor(page)).not.toContainText("// draft");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
});

test("an on-disk change under a draft raises the conflict banner; Reload takes the disk", async ({
	page,
}) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // mine");

	writeFileSync(path, "export const value = 'agent';\n");
	const banner = page.getByTestId("file-conflict-banner");
	await expect(banner).toContainText("Changed on disk since you started editing", {
		timeout: 10_000,
	});
	await expect(visibleEditor(page)).toContainText("export const value = 1; // mine");

	await page.getByTestId("file-conflict-reload").click();
	await expect(banner).toHaveCount(0);
	await expect(visibleEditor(page)).toContainText("export const value = 'agent';");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 'agent';\n");
});

test("Overwrite writes the draft over a disk change that refused the save", async ({ page }) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // mine");

	writeFileSync(path, "export const value = 'agent';\n");
	await pressEditorShortcut(page, "s");
	const banner = page.getByTestId("file-conflict-banner");
	await expect(banner).toBeVisible({ timeout: 10_000 });
	expect(readFileSync(path, "utf8")).toBe("export const value = 'agent';\n");

	await page.getByTestId("file-conflict-overwrite").click();
	await expect(banner).toHaveCount(0);
	await expect(page.getByTestId("toast").filter({ hasText: "Saved edit.ts" })).toBeVisible();
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 1; // mine\n");
	await expect(visibleEditor(page)).toContainText("export const value = 1; // mine");
});

test("a reconnect keeps a dirty tab's draft on screen, and the next edit and save keep it", async ({
	page,
}) => {
	let socket: WebSocketRoute | undefined;
	let offline = false;
	await page.routeWebSocket(/\/ws(\?|$)/, async (ws) => {
		if (offline) return ws.close();
		socket = ws;
		ws.connectToServer();
	});
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // before");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	offline = true;
	await socket?.close();
	const status = page.getByTestId("connection-status");
	await expect(status).toHaveAttribute("data-status", "disconnected");
	offline = false;
	await expect(status).toHaveAttribute("data-status", "connected", { timeout: 15_000 });

	await expect(visibleEditor(page)).toContainText("export const value = 1; // before");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await typeAtLineEnd(page, "export const value = 1; // before", " after");
	await pressEditorShortcut(page, "s");
	await expect(page.getByTestId("toast").filter({ hasText: "Saved edit.ts" })).toBeVisible();
	expect(readFileSync(path, "utf8")).toBe("export const value = 1; // before after\n");
});

test("saving a file that starts with a UTF-8 BOM keeps the BOM and the undo history", async ({
	page,
}) => {
	const { path, tab } = await openEditableFile(page, "\uFEFFexport const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // bom");
	await pressEditorShortcut(page, "s");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	const written = readFileSync(path);
	expect([...written.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	expect(written.subarray(3).toString("utf8")).toBe("export const value = 1; // bom\n");

	await pressEditorShortcut(page, "z");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await expect(visibleEditor(page)).not.toContainText("// bom");
});

test("a dirty source view refuses new review comments until it is saved", async ({ page }) => {
	const { tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // draft");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	await visibleEditor(page).getByText("value", { exact: true }).dblclick();
	const addComment = page.getByTestId("review-add-icon");
	await expect(addComment).toBeVisible();
	await expect(addComment).toHaveAttribute("aria-disabled", "true");

	await pressEditorShortcut(page, "s");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	await expect(addComment).toHaveAttribute("aria-disabled", "false");
	await addComment.click();
	await expect(page.getByTestId("review-composer")).toBeVisible();
});

test("saving text typed and erased back by hand clears the dot", async ({ page }) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", "!");
	await page.keyboard.press("Backspace");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	await pressEditorShortcut(page, "s");
	await expect(page.getByTestId("toast").filter({ hasText: "Saved edit.ts" })).toBeVisible();
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 1;\n");
});

test("editing keys work in a file tab: word delete, add next occurrence, toggle comment", {
	tag: "@webkit",
}, async ({ page }) => {
	const { path, tab } = await openEditableFile(page, "foo = 1;\n");
	writeFileSync(path, "foo = 1;\nfoo += 1; // trailing word\n");
	await expect(visibleEditor(page)).toContainText("trailing word", { timeout: 10_000 });
	const apple = await page.evaluate(() => navigator.userAgent.includes("Macintosh"));

	await typeAtLineEnd(page, "foo += 1; // trailing word", "");
	await page.keyboard.press(`${apple ? "Alt" : "Control"}+Backspace`);
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await expect(visibleEditor(page)).not.toContainText("trailing word");
	await expect(visibleEditor(page)).toContainText("foo += 1; // trailing");

	await visibleEditor(page).getByText("foo = 1;", { exact: true }).click();
	await page.keyboard.press("Home");
	await pressEditorShortcut(page, "d");
	await pressEditorShortcut(page, "d");
	await page.keyboard.type("bar");
	await expect(visibleEditor(page)).toContainText("bar = 1;");
	await expect(visibleEditor(page)).toContainText("bar += 1; // trailing");
	await expect(visibleEditor(page)).not.toContainText("foo");

	await pressEditorShortcut(page, "/");
	await expect(visibleEditor(page)).toContainText("// bar = 1;");
	await expect(visibleEditor(page)).toContainText("// bar += 1; // trailing");

	await pressEditorShortcut(page, "s");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("// bar = 1;\n// bar += 1; // trailing \n");
});

test("a draft makes leaving the page ask, and Close project and Remove workspace name it", async ({
	page,
}) => {
	const { tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // draft");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	await revealWorkbenchTool(page, "projects");
	const dialog = page.getByTestId("confirm-dialog");
	await page.getByTestId("project-item").first().click({ button: "right" });
	await page.getByTestId("project-menu-close").click();
	await expect(dialog.getByTestId("unsaved-files-note")).toHaveText(
		"1 open file has unsaved changes. They stay open in the background and come back when you reopen the project.",
	);
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toHaveCount(0);

	await openWorkspaceMenu(worktreeRows(page).first());
	await page.getByTestId("workspace-remove").click();
	await expect(dialog.getByTestId("unsaved-files-note")).toHaveText(
		"1 open file has unsaved changes. Save it first to keep them.",
	);
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toHaveCount(0);

	const prompt = page.waitForEvent("dialog");
	await page.close({ runBeforeUnload: true });
	const beforeUnload = await prompt;
	expect(beforeUnload.type()).toBe("beforeunload");
	await beforeUnload.dismiss();
	expect(page.isClosed()).toBe(false);
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	const again = page.waitForEvent("dialog");
	await page.close({ runBeforeUnload: true });
	await (await again).accept();
	await expect.poll(() => page.isClosed()).toBe(true);
});

test("another window opening and closing the same file leaves this window's draft alone", async ({
	page,
	context,
}) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // mine");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();

	const other = await context.newPage();
	await other.goto("/");
	await expect(other.getByTestId("connection-status")).toHaveAttribute("data-status", "connected");
	await revealFirstProjectWorkspaces(other);
	await worktreeRows(other).first().getByRole("treeitem").click();
	await revealWorkbenchTool(other, "files");
	await other.getByTestId("file-node").filter({ hasText: "edit.ts" }).dblclick();
	const otherTab = other.getByTestId("editor-tab").filter({ hasText: "edit.ts" });
	await expect(otherTab).toBeVisible();
	await expect(otherTab.getByTestId("file-tab-dirty")).toHaveCount(0);
	await otherTab.hover();
	await otherTab.getByTestId("editor-tab-close").click();
	await expect(otherTab).toHaveCount(0);
	await other.close();

	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	await expect(visibleEditor(page)).toContainText("export const value = 1; // mine");
	await visibleEditor(page).getByText("export const value = 1; // mine", { exact: true }).click();
	await pressEditorShortcut(page, "s");
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 1; // mine\n");
});

test("a save after the file was deleted offers Discard instead of Reload", async ({ page }) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	await typeAtLineEnd(page, "export const value = 1;", " // mine");
	rmSync(path);
	await pressEditorShortcut(page, "s");

	const banner = page.getByTestId("file-conflict-banner");
	await expect(banner).toContainText("Deleted on disk since you started editing", {
		timeout: 10_000,
	});
	await expect(page.getByTestId("file-conflict-reload")).toHaveCount(0);
	await page.getByTestId("file-conflict-discard").click();
	await expect(tab).toHaveCount(0);
	await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
	expect(existsSync(path)).toBe(false);
});

test("dropping a Files-tree row on an open file inserts its relative path at the drop point and dirties the tab", {
	tag: "@webkit",
}, async ({ page }) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	writeFileSync(join(workspace.worktreePath, "edit.ts"), "const first = 1;\nconst second = 2;\n");
	writeFileSync(join(workspace.worktreePath, "dragged name.ts"), "export {};\n");
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "edit.ts" }).dblclick();
	const tab = page.getByTestId("editor-tab").filter({ hasText: "edit.ts" });
	await expect(visibleEditor(page)).toContainText("const second");

	const second = visibleEditor(page).locator(".view-line").filter({ hasText: "const second" });
	const surface = visibleEditor(page).locator(".lines-content");
	const box = await settledBox(second);
	const origin = await settledBox(surface);
	await page
		.getByTestId("file-node")
		.filter({ hasText: "dragged name.ts" })
		.dragTo(surface, {
			targetPosition: { x: 400, y: box.y - origin.y + box.height / 2 },
		});

	await expect(visibleEditor(page)).toContainText("const second = 2;dragged name.ts");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
});

test("a tree drop into a tab with a disk conflict edits the draft, keeps the banner, and Overwrite writes both", {
	tag: "@webkit",
}, async ({ page }) => {
	const { path, tab } = await openEditableFile(page, "export const value = 1;\n");
	const worktree = join(path, "..");
	writeFileSync(join(worktree, "dropped.ts"), "export {};\n");
	await typeAtLineEnd(page, "export const value = 1;", " // mine");
	writeFileSync(path, "export const value = 'agent';\n");
	const banner = page.getByTestId("file-conflict-banner");
	await expect(banner).toBeVisible({ timeout: 10_000 });

	const line = visibleEditor(page).locator(".view-line").filter({ hasText: "// mine" });
	const surface = visibleEditor(page).locator(".lines-content");
	const box = await settledBox(line);
	const origin = await settledBox(surface);
	await page
		.getByTestId("file-node")
		.filter({ hasText: "dropped.ts" })
		.dragTo(surface, { targetPosition: { x: 600, y: box.y - origin.y + box.height / 2 } });

	await expect(visibleEditor(page)).toContainText("export const value = 1; // minedropped.ts");
	await expect(banner).toBeVisible();
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
	expect(readFileSync(path, "utf8")).toBe("export const value = 'agent';\n");

	await page.getByTestId("file-conflict-overwrite").click();
	await expect(banner).toHaveCount(0);
	await expect(tab.getByTestId("file-tab-dirty")).toHaveCount(0);
	expect(readFileSync(path, "utf8")).toBe("export const value = 1; // minedropped.ts\n");
});

test("an open file accepts only file drags, and inserts a file:// URI list's paths at the drop point", {
	tag: "@webkit",
}, async ({ page }) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	writeFileSync(join(workspace.worktreePath, "edit.ts"), "const first = 1;\nconst second = 2;\n");
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "edit.ts" }).dblclick();
	const tab = page.getByTestId("editor-tab").filter({ hasText: "edit.ts" });
	await expect(visibleEditor(page)).toContainText("const second");

	const second = visibleEditor(page).locator(".view-line").filter({ hasText: "const second" });
	const surface = visibleEditor(page).locator(".lines-content");
	const box = await settledBox(second);
	const origin = await settledBox(surface);
	const container = visibleEditor(page).locator("xpath=..");
	const link = { data: { "text/uri-list": "https://example.com/" } };
	const text = { data: { "text/plain": "hello" } };
	expect((await dispatchDrag(container, "dragover", link)).stopped).toBe(false);
	expect((await dispatchDrag(container, "dragover", text)).stopped).toBe(false);
	expect(await dispatchDrag(container, "dragover", { names: ["a.txt"] })).toEqual({
		prevented: true,
		stopped: true,
	});

	await dispatchDrag(surface, "drop", {
		names: ["in tree.ts", "out.ts"],
		data: {
			"text/uri-list": `${pathToFileURL(join(workspace.worktreePath, "src", "in tree.ts")).href}\nfile:///elsewhere/out.ts`,
		},
		point: { x: origin.x + 400, y: box.y + box.height / 2 },
	});

	await expect(visibleEditor(page)).toContainText("const second = 2;src/in tree.ts");
	await expect(visibleEditor(page)).toContainText("/elsewhere/out.ts");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
});

test("a native file drop on an open file inserts its paths at the drop point", {
	tag: "@webkit",
}, async ({ page }) => {
	await installNativeFileDropShell(page);
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	writeFileSync(join(workspace.worktreePath, "edit.ts"), "const first = 1;\nconst second = 2;\n");
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "edit.ts" }).dblclick();
	const tab = page.getByTestId("editor-tab").filter({ hasText: "edit.ts" });
	await expect(visibleEditor(page)).toContainText("const second");

	const second = visibleEditor(page).locator(".view-line").filter({ hasText: "const second" });
	const paths = [join(workspace.worktreePath, "src", "in tree.ts"), "/elsewhere/out.ts"];
	await expect.poll(() => pushNativeFileDropOn(second, paths, 400)).toBe(true);

	await expect(visibleEditor(page)).toContainText("const second = 2;src/in tree.ts");
	await expect(visibleEditor(page)).toContainText("/elsewhere/out.ts");
	await expect(visibleEditor(page)).toContainText("const first = 1;");
	await expect(tab.getByTestId("file-tab-dirty")).toBeVisible();
});

test("a file promise the macOS shell staged lands in an open file as its workspace path", {
	tag: "@webkit",
}, async ({ page }) => {
	const staging = join(E2E_DATA_DIR, "drop-staging");
	const staged = join(staging, crypto.randomUUID(), "0", "staged shot.png");
	mkdirSync(dirname(staged), { recursive: true });
	writeFileSync(staged, "png");
	await installNativeFileDropShell(page, { stagingDirectory: staging });
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	writeFileSync(join(workspace.worktreePath, "notes.ts"), "const first = 1;\nconst second = 2;\n");
	await revealWorkbenchTool(page, "files");
	await page.getByTestId("file-node").filter({ hasText: "notes.ts" }).dblclick();
	await expect(visibleEditor(page)).toContainText("const second");

	const second = visibleEditor(page).locator(".view-line").filter({ hasText: "const second" });
	await expect.poll(() => pushNativeFileDropOn(second, [staged], 400)).toBe(true);

	await expect(visibleEditor(page)).toContainText(
		"const second = 2;.thinkrail-drops/staged shot.png",
	);
	expect(
		readFileSync(join(workspace.worktreePath, ".thinkrail-drops", "staged shot.png"), "utf8"),
	).toBe("png");
	expect(existsSync(staged)).toBe(false);
});
