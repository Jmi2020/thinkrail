import { releaseEditingSession } from "@thinkrail/resource-renderers";
import { tupleKey } from "../lib";
import { type EditorTab, useAppStore } from "../store";

export function fileEditSessionKey(workspaceId: string, tabId: string): string {
	return tupleKey("file-edit", workspaceId, tabId);
}

function openSessionKeys(tabsByWorkspace: Record<string, EditorTab[]>): Set<string> {
	const keys = new Set<string>();
	for (const [workspaceId, tabs] of Object.entries(tabsByWorkspace)) {
		for (const tab of tabs)
			if (tab.kind === "file") keys.add(fileEditSessionKey(workspaceId, tab.id));
	}
	return keys;
}

export function initFileEditSessionRelease(): void {
	let tabs = useAppStore.getState().tabsByWorkspace;
	let open = openSessionKeys(tabs);
	useAppStore.subscribe((state) => {
		if (state.tabsByWorkspace === tabs) return;
		tabs = state.tabsByWorkspace;
		const next = openSessionKeys(tabs);
		for (const key of open) if (!next.has(key)) releaseEditingSession(key);
		open = next;
	});
}
