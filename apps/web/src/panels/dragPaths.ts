import type { HostPlatform } from "@thinkrail/contracts";

export const PATH_DRAG_MIME = "application/x-thinkrail-path";

export interface PathDragItem {
	workspaceId: string;
	path: string;
	absPath: string;
	isDir: boolean;
}

function isPathDragItem(value: unknown): value is PathDragItem {
	if (typeof value !== "object" || value === null) return false;
	return (
		typeof Reflect.get(value, "workspaceId") === "string" &&
		typeof Reflect.get(value, "path") === "string" &&
		typeof Reflect.get(value, "absPath") === "string" &&
		typeof Reflect.get(value, "isDir") === "boolean"
	);
}

export function parsePathDrag(raw: string): PathDragItem[] {
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return [];
	}
	const list = Array.isArray(value) ? value : [value];
	return list.length > 0 && list.every(isPathDragItem) ? list : [];
}

export function writePathDrag(dataTransfer: DataTransfer, items: readonly PathDragItem[]): void {
	dataTransfer.setData(PATH_DRAG_MIME, JSON.stringify(items));
	dataTransfer.setData("text/plain", items.map((item) => item.absPath).join("\n"));
	dataTransfer.effectAllowed = "copy";
}

export function readPathDrag(dataTransfer: DataTransfer): PathDragItem[] {
	return parsePathDrag(dataTransfer.getData(PATH_DRAG_MIME));
}

export function hasPathDrag(types: readonly string[]): boolean {
	return types.includes(PATH_DRAG_MIME);
}

function quotePath(path: string, platform: HostPlatform | null): string {
	return platform === "win32"
		? `'${path.replaceAll("'", "''")}'`
		: `'${path.replaceAll("'", "'\\''")}'`;
}

export function quotePathsForTerminal(
	absPaths: readonly string[],
	platform: HostPlatform | null,
): string {
	if (absPaths.length === 0) return "";
	return `${absPaths.map((path) => quotePath(path, platform)).join(" ")} `;
}

export function editorPathsText(items: readonly PathDragItem[], workspaceId: string): string {
	return items
		.map((item) => (item.workspaceId === workspaceId ? item.path : item.absPath))
		.join("\n");
}

export function absolutePath(root: string, path: string, platform: HostPlatform | null): string {
	if (platform === "win32") return `${root.replace(/[\\/]+$/, "")}\\${path.replaceAll("/", "\\")}`;
	return `${root.replace(/\/+$/, "")}/${path}`;
}
