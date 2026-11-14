import { WORKSPACE_VIEW_ROUTE } from "@thinkrail/contracts";
import {
	describeResource,
	PENDING_TEXT_META,
	type ResourceContent,
	type ResourceDescriptor,
	resourceContent,
} from "@thinkrail/resource-renderers";
import { useEffect, useRef } from "react";
import { type FileTab, useAppStore } from "../store";
import { getTransport } from "../transport";

export const FILES_ROUTE = "/files";
export const BLOB_ROUTE = "/blob";

function encodeResourcePath(path: string): string {
	return path.split("/").map(encodeURIComponent).join("/");
}

export function resourceBytesUrl(workspaceId: string, path: string, oid?: string | null): string {
	const base = getTransport().httpBase();
	const workspace = encodeURIComponent(workspaceId);
	return oid
		? `${base}${BLOB_ROUTE}/${workspace}/${encodeURIComponent(oid)}/${encodeResourcePath(path)}`
		: `${base}${FILES_ROUTE}/${workspace}/${encodeResourcePath(path)}`;
}

export function resourceViewUrl(workspaceId: string, path: string): string {
	return `${getTransport().httpBase()}${WORKSPACE_VIEW_ROUTE}${encodeURIComponent(workspaceId)}/${encodeResourcePath(path)}`;
}

export function isBrowserPage(path: string): boolean {
	return /\.x?html?$/i.test(path);
}

export function openInBrowser(workspaceId: string, path: string): void {
	window.open(resourceViewUrl(workspaceId, path), "_blank", "noopener,noreferrer");
}

type FileTabResource = Pick<FileTab, "workspaceId" | "path" | "meta" | "external">;

export function fileTabResource(tab: FileTabResource): ResourceDescriptor {
	const described = describeResource(tab.workspaceId, tab.path, tab.meta ?? PENDING_TEXT_META);
	if (!tab.external || described.text) return described;
	const { mime: _mime, ...bytesOnly } = described;
	return bytesOnly;
}

export function fileTabContent(tab: FileTabResource & Pick<FileTab, "content">): ResourceContent {
	return resourceContent(tab.content, tab.meta, () =>
		tab.external ? null : resourceBytesUrl(tab.workspaceId, tab.path),
	);
}

export function useResetViewStateOnImplementationChange(
	workspaceId: string,
	tabId: string,
	implementationKey: string,
): void {
	const previousRef = useRef({ workspaceId, tabId, implementationKey });
	useEffect(() => {
		const previous = previousRef.current;
		previousRef.current = { workspaceId, tabId, implementationKey };
		if (
			previous.workspaceId === workspaceId &&
			previous.tabId === tabId &&
			previous.implementationKey !== implementationKey
		) {
			useAppStore.getState().setTabViewState(workspaceId, tabId, undefined);
		}
	}, [workspaceId, tabId, implementationKey]);
}
