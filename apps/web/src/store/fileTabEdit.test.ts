import { beforeEach, expect, test } from "bun:test";
import type { ResourceMeta } from "@thinkrail/contracts";
import { type FileTab, useAppStore } from "./appStore";
import { selectDirtyFileTabIdentities } from "./selectors";

const BASE: ResourceMeta = { hash: "base", byteLength: 5, text: true };

beforeEach(() => {
	useAppStore.setState(useAppStore.getInitialState(), true);
	useAppStore.getState().openTab(
		{
			kind: "file",
			id: "a",
			workspaceId: "ws",
			name: "a.ts",
			path: "a.ts",
			content: "base\n",
			meta: BASE,
			loadedTick: 1,
		},
		"preview",
	);
	useAppStore.setState({ layoutIntents: [] });
});

function fileTab(): FileTab {
	const tab = useAppStore.getState().tabsByWorkspace.ws?.find((candidate) => candidate.id === "a");
	if (tab?.kind !== "file") throw new Error("Missing file tab");
	return tab;
}

test("the first draft keeps a preview tab without navigating, later drafts only write", () => {
	const { setFileTabDraft } = useAppStore.getState();
	setFileTabDraft("ws", "a", "base\nmore");

	expect(fileTab().edit).toEqual({ draft: "base\nmore" });
	expect(useAppStore.getState().previewTabByWorkspace.ws).toBeUndefined();
	expect(useAppStore.getState().layoutIntents).toMatchObject([
		{ kind: "select", tabId: "a", keep: true, focus: false, countNavigation: false },
	]);

	setFileTabDraft("ws", "a", "base\nmore!");
	expect(fileTab().edit).toEqual({ draft: "base\nmore!" });
	expect(useAppStore.getState().layoutIntents).toHaveLength(1);
	expect(selectDirtyFileTabIdentities(useAppStore.getState(), "ws")).toHaveLength(1);

	setFileTabDraft("ws", "a", null);
	expect(fileTab().edit).toBeUndefined();
	expect(selectDirtyFileTabIdentities(useAppStore.getState(), "ws")).toEqual([]);
});

test("a fresh read replaces a clean tab but only flags a conflict under a draft", () => {
	const { updateFileTabContent, setFileTabDraft } = useAppStore.getState();
	const agent: ResourceMeta = { hash: "agent", byteLength: 6, text: true };

	updateFileTabContent("ws", "a", "agent\n", agent, 2);
	expect(fileTab()).toMatchObject({ content: "agent\n", meta: agent, loadedTick: 2 });

	setFileTabDraft("ws", "a", "mine\n");
	updateFileTabContent("ws", "a", "agent\n", agent, 3);
	expect(fileTab()).toMatchObject({ content: "agent\n", loadedTick: 3, edit: { draft: "mine\n" } });
	expect(fileTab().edit?.conflict).toBeUndefined();

	const later: ResourceMeta = { hash: "later", byteLength: 6, text: true };
	updateFileTabContent("ws", "a", "later\n", later, 4);
	expect(fileTab()).toMatchObject({
		content: "agent\n",
		meta: agent,
		loadedTick: 4,
		edit: { draft: "mine\n", conflict: { diskHash: "later" } },
	});
});

test("a save clears the draft it wrote and keeps one typed while it was in flight", () => {
	const { setFileTabDraft, setFileTabConflict, markFileTabSaved } = useAppStore.getState();
	const saved: ResourceMeta = { hash: "saved", byteLength: 6, text: true };

	setFileTabDraft("ws", "a", "saved\n");
	setFileTabConflict("ws", "a", null);
	expect(fileTab().edit?.conflict).toEqual({ diskHash: null });
	markFileTabSaved("ws", "a", "saved\n", saved);
	expect(fileTab()).toMatchObject({ content: "saved\n", meta: saved });
	expect(fileTab().edit).toBeUndefined();

	setFileTabDraft("ws", "a", "saved\nand more\n");
	setFileTabConflict("ws", "a", "other");
	markFileTabSaved("ws", "a", "saved\nand\n", { ...saved, hash: "mid" });
	expect(fileTab()).toMatchObject({ content: "saved\nand\n", meta: { hash: "mid" } });
	expect(fileTab().edit).toEqual({ draft: "saved\nand more\n" });
});

test("a conflict needs a draft to attach to", () => {
	useAppStore.getState().setFileTabConflict("ws", "a", "other");
	expect(fileTab().edit).toBeUndefined();
});
