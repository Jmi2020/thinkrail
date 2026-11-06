import { t } from "@thinkrail/locales/react";
import { editingSession } from "@thinkrail/resource-renderers";
import { type FileTab, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { fileEditSessionKey } from "./fileEditSessions";

interface SaveRequest {
	text?: string;
	expectHash?: string | null;
}

const saving = new Map<string, SaveRequest | null>();

function currentFileTab(workspaceId: string, id: string): FileTab | undefined {
	const tab = useAppStore
		.getState()
		.tabsByWorkspace[workspaceId]?.find((candidate) => candidate.id === id);
	return tab?.kind === "file" ? tab : undefined;
}

export async function saveFileTab(
	workspaceId: string,
	id: string,
	request: SaveRequest = {},
): Promise<void> {
	const key = fileEditSessionKey(workspaceId, id);
	if (saving.has(key)) {
		saving.set(key, {
			...(request.expectHash === undefined ? {} : { expectHash: request.expectHash }),
		});
		return;
	}
	const tab = currentFileTab(workspaceId, id);
	const session = editingSession(key);
	const content = request.text ?? session?.text();
	if (!tab?.edit || !tab.meta || content === undefined) return;
	saving.set(key, null);
	try {
		const result = await getTransport().request("fs.writeFile", {
			workspaceId,
			path: tab.path,
			content,
			expectHash: request.expectHash === undefined ? tab.meta.hash : request.expectHash,
		});
		if (result.ok) {
			useAppStore.getState().markFileTabSaved(workspaceId, id, content, result.meta);
			if (!session) useAppStore.getState().setFileTabDirty(workspaceId, id, false);
			else if (editingSession(key) === session) session.syncSaved(content);
			toast.success(t("panels.filePane.saved", { name: tab.name }));
		} else {
			useAppStore.getState().setFileTabConflict(workspaceId, id, result.currentHash);
		}
	} catch (error) {
		toast.error(errorText(error), t("panels.filePane.saveFailed", { name: tab.name }));
	} finally {
		const queued = saving.get(key);
		saving.delete(key);
		if (queued) void saveFileTab(workspaceId, id, queued);
	}
}
