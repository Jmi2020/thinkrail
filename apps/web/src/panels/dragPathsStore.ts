import type { NativeFileDrop } from "@thinkrail/contracts";
import { i18n } from "@thinkrail/locales/react";
import { selectWorkspaceById, toast, useAppStore } from "../store";
import { getTransport, supportsDroppedFileAdoption } from "../transport";
import { type PathDragContext, type ResolvedPathDrag, readPathDrag } from "./dragPaths";
import {
	adoptStagedDropPaths,
	nativeDropStaging,
	nativeFileDropNotice,
	readNativeDropBridge,
	readOsDrop,
	resolveOsDropPaths,
} from "./osDrop";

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

export function notifyNativeFileDrop(drop: NativeFileDrop): void {
	const notice = nativeFileDropNotice(drop);
	if (notice?.kind === "unavailable") toast.error(i18n.t("panels.dragPaths.unavailable"));
	if (notice?.kind === "unresolved") {
		toast.error(i18n.t("panels.dragPaths.unresolved", { count: notice.count }));
	}
}

export async function readOsDropPaths(dataTransfer: DataTransfer): Promise<string[]> {
	const paths = await resolveOsDropPaths(
		readOsDrop(dataTransfer),
		useAppStore.getState().hostPlatform,
		readNativeDropBridge(),
	);
	if (paths === null) return [];
	if (paths.length === 0) toast.error(i18n.t("panels.dragPaths.unavailable"));
	return paths;
}

export async function adoptDroppedPaths(
	workspaceId: string,
	paths: readonly string[],
): Promise<string[] | null> {
	const adopted = await adoptStagedDropPaths(
		paths,
		nativeDropStaging(readNativeDropBridge()),
		(staged) =>
			supportsDroppedFileAdoption(useAppStore.getState().protocolVersion)
				? getTransport().request("fs.adoptDroppedFiles", { workspaceId, paths: staged })
				: Promise.reject(new Error("The host cannot adopt dropped files")),
	);
	if (adopted === null) toast.error(i18n.t("panels.dragPaths.unavailable"));
	return adopted;
}
