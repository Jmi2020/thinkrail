import type { TerminalPathTarget } from "@thinkrail/contracts";
import { supportsTerminalLinks, useAppStore } from "../store";
import { getTransport } from "../transport";
import { openExternalFileInTab, openFileAtLine, openFileInTab } from "./openTabs";
import type { TerminalLinkTarget } from "./terminalLinks";

export function resolveTerminalPaths(
	id: string | null,
	candidates: string[],
): Promise<TerminalPathTarget[]> {
	if (id === null || !supportsTerminalLinks(useAppStore.getState().protocolVersion)) {
		return Promise.resolve([]);
	}
	return getTransport()
		.request("terminal.resolvePaths", { id, candidates, external: true })
		.then(({ targets }) => targets);
}

export function openTerminalLink(workspaceId: string, target: TerminalLinkTarget): void {
	if (target.kind === "url") {
		window.open(target.url, "_blank", "noopener,noreferrer");
	} else if (target.kind === "dir") {
		useAppStore.getState().revealFolderInFiles(workspaceId, target.path);
	} else {
		const at =
			target.line === undefined
				? undefined
				: { line: target.line, ...(target.column === undefined ? {} : { column: target.column }) };
		if (target.kind === "externalFile")
			void openExternalFileInTab(workspaceId, target.path, "keep", at);
		else if (at) void openFileAtLine(workspaceId, target.path, at, "keep");
		else void openFileInTab(workspaceId, target.path, "keep");
	}
}
