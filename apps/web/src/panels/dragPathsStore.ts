import { i18n } from "@thinkrail/locales/react";
import { selectWorkspaceById, toast, useAppStore } from "../store";
import { type PathDragContext, type ResolvedPathDrag, readPathDrag } from "./dragPaths";

export function pathDragContext(): PathDragContext {
	const state = useAppStore.getState();
	return {
		rootOf: (workspaceId) => selectWorkspaceById(state, workspaceId)?.worktreePath,
		platform: state.hostPlatform,
	};
}

export function readTreeDrag(dataTransfer: DataTransfer): ResolvedPathDrag[] {
	return readPathDrag(dataTransfer, pathDragContext());
}

export function notifyRefusedPaths(refused: number): void {
	if (refused > 0) toast.error(i18n.t("panels.dragPaths.refused", { count: refused }));
}
