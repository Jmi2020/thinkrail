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

export function keepsUnsavedTab(
	tab: EditorTab,
	identity: string,
	closingLocally: ReadonlySet<string>,
): boolean {
	return tab.kind === "file" && tab.edit !== undefined && !closingLocally.has(identity);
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

function hasDirtyFileTab(tabsByWorkspace: Record<string, EditorTab[]>): boolean {
	for (const tabs of Object.values(tabsByWorkspace)) {
		for (const tab of tabs) if (tab.kind === "file" && tab.edit) return true;
	}
	return false;
}

function warnBeforeUnload(event: BeforeUnloadEvent): void {
	event.preventDefault();
	event.returnValue = "";
}

type UnloadTarget = Pick<Window, "addEventListener" | "removeEventListener">;

export function initUnsavedChangesGuard(target: UnloadTarget = window): () => void {
	let tabs: Record<string, EditorTab[]> | null = null;
	let guarded = false;
	const sync = (next: Record<string, EditorTab[]>) => {
		if (next === tabs) return;
		tabs = next;
		const dirty = hasDirtyFileTab(next);
		if (dirty === guarded) return;
		guarded = dirty;
		if (dirty) target.addEventListener("beforeunload", warnBeforeUnload);
		else target.removeEventListener("beforeunload", warnBeforeUnload);
	};
	sync(useAppStore.getState().tabsByWorkspace);
	const unsubscribe = useAppStore.subscribe((state) => sync(state.tabsByWorkspace));
	return () => {
		unsubscribe();
		if (guarded) target.removeEventListener("beforeunload", warnBeforeUnload);
		guarded = false;
	};
}
