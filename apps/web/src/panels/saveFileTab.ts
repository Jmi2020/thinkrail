import { t } from "@thinkrail/locales/react";
import { tupleKey } from "../lib";
import { type FileTab, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";

const saving = new Set<string>();

function currentFileTab(workspaceId: string, id: string): FileTab | undefined {
	const tab = useAppStore
		.getState()
		.tabsByWorkspace[workspaceId]?.find((candidate) => candidate.id === id);
	return tab?.kind === "file" ? tab : undefined;
}

export async function saveFileTab(
	workspaceId: string,
	id: string,
	expectHash?: string | null,
): Promise<void> {
	const tab = currentFileTab(workspaceId, id);
	const key = tupleKey("save", workspaceId, id);
	if (!tab?.edit || !tab.meta || saving.has(key)) return;
	saving.add(key);
	const content = tab.edit.draft;
	try {
		const result = await getTransport().request("fs.writeFile", {
			workspaceId,
			path: tab.path,
			content,
			expectHash: expectHash === undefined ? tab.meta.hash : expectHash,
		});
		if (result.ok) {
			useAppStore.getState().markFileTabSaved(workspaceId, id, content, result.meta);
			toast.success(t("panels.filePane.saved", { name: tab.name }));
		} else {
			useAppStore.getState().setFileTabConflict(workspaceId, id, result.currentHash);
		}
	} catch (error) {
		toast.error(errorText(error), t("panels.filePane.saveFailed", { name: tab.name }));
	} finally {
		saving.delete(key);
	}
}
