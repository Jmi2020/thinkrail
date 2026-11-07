import { beforeEach, expect, test } from "bun:test";
import type { ResourceMeta } from "@thinkrail/contracts";
import { type FileTab, useAppStore } from "./appStore";
import { selectDirtyFileTabCount, selectDirtyFileTabIdentities } from "./selectors";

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

test("turning dirty keeps a preview tab without navigating; repeating it writes nothing", () => {
	const { setFileTabDirty } = useAppStore.getState();
	setFileTabDirty("ws", "a", true);

	expect(fileTab().edit).toEqual({});
	expect(useAppStore.getState().previewTabByWorkspace.ws).toBeUndefined();
	expect(useAppStore.getState().layoutIntents).toMatchObject([
		{ kind: "select", tabId: "a", keep: true, focus: false, countNavigation: false },
	]);
	expect(selectDirtyFileTabIdentities(useAppStore.getState(), "ws")).toHaveLength(1);

	const tabs = useAppStore.getState().tabsByWorkspace;
	setFileTabDirty("ws", "a", true);
	expect(useAppStore.getState().tabsByWorkspace).toBe(tabs);
	expect(useAppStore.getState().layoutIntents).toHaveLength(1);

	setFileTabDirty("ws", "a", false);
	expect(fileTab().edit).toBeUndefined();
	expect(selectDirtyFileTabIdentities(useAppStore.getState(), "ws")).toEqual([]);
});

test("a fresh read replaces a clean tab but only flags a conflict on a dirty one", () => {
	const { updateFileTabContent, setFileTabDirty } = useAppStore.getState();
	const agent: ResourceMeta = { hash: "agent", byteLength: 6, text: true };

	updateFileTabContent("ws", "a", "agent\n", agent, 2);
	expect(fileTab()).toMatchObject({ content: "agent\n", meta: agent, loadedTick: 2 });

	setFileTabDirty("ws", "a", true);
	const later: ResourceMeta = { hash: "later", byteLength: 6, text: true };
	updateFileTabContent("ws", "a", "later\n", later, 3);
	expect(fileTab()).toMatchObject({
		content: "agent\n",
		meta: agent,
		loadedTick: 3,
		edit: { conflict: { diskHash: "later" } },
	});

	updateFileTabContent("ws", "a", "agent\n", undefined, 4);
	expect(fileTab()).toMatchObject({ loadedTick: 4, edit: { conflict: { diskHash: "later" } } });

	updateFileTabContent("ws", "a", "agent\n", agent, 5);
	expect(fileTab()).toMatchObject({ content: "agent\n", loadedTick: 5, edit: {} });
	expect(fileTab().edit?.conflict).toBeUndefined();
});

test("a save moves the base and drops the conflict but leaves dirtiness to the editor", () => {
	const { setFileTabDirty, setFileTabConflict, markFileTabSaved } = useAppStore.getState();
	const saved: ResourceMeta = { hash: "saved", byteLength: 6, text: true };

	setFileTabDirty("ws", "a", true);
	setFileTabConflict("ws", "a", null);
	expect(fileTab().edit?.conflict).toEqual({ diskHash: null });
	markFileTabSaved("ws", "a", "saved\n", saved);
	expect(fileTab()).toMatchObject({ content: "saved\n", meta: saved, edit: {} });
	expect(fileTab().edit?.conflict).toBeUndefined();
});

test("a conflict needs a dirty tab to attach to", () => {
	useAppStore.getState().setFileTabConflict("ws", "a", "other");
	expect(fileTab().edit).toBeUndefined();
});

test("the dirty file tab count covers only the named workspaces", () => {
	const { setFileTabDirty } = useAppStore.getState();
	expect(selectDirtyFileTabCount(useAppStore.getState(), ["ws"])).toBe(0);
	setFileTabDirty("ws", "a", true);
	expect(selectDirtyFileTabCount(useAppStore.getState(), ["ws"])).toBe(1);
	expect(selectDirtyFileTabCount(useAppStore.getState(), ["other"])).toBe(0);
	expect(selectDirtyFileTabCount(useAppStore.getState(), ["other", "ws"])).toBe(1);
});
