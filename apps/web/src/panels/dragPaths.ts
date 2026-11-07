import type { HostPlatform } from "@thinkrail/contracts";

export const PATH_DRAG_MIME = "application/x-thinkrail-path";

export interface PathDragItem {
	workspaceId: string;
	path: string;
	isDir: boolean;
}

export interface ResolvedPathDrag extends PathDragItem {
	absPath: string;
}

export interface PathDragContext {
	rootOf(workspaceId: string): string | undefined;
	platform: HostPlatform | null;
}

export interface DropText {
	text: string;
	refused: number;
}

let activeNonce: string | null = null;

function clearActiveDrag(): void {
	activeNonce = null;
}

function isPathDragItem(value: unknown): value is PathDragItem {
	if (typeof value !== "object" || value === null) return false;
	return (
		typeof Reflect.get(value, "workspaceId") === "string" &&
		typeof Reflect.get(value, "path") === "string" &&
		typeof Reflect.get(value, "isDir") === "boolean"
	);
}

export function absolutePath(root: string, path: string, platform: HostPlatform | null): string {
	if (platform === "win32") return `${root.replace(/[\\/]+$/, "")}\\${path.replaceAll("/", "\\")}`;
	return `${root.replace(/\/+$/, "")}/${path}`;
}

function isContainedRelative(path: string): boolean {
	if (path === "" || /^([/\\]|[A-Za-z]:)/.test(path)) return false;
	return !path.split(/[/\\]/).includes("..");
}

function isUnsafeCode(code: number, platform: HostPlatform | null): boolean {
	if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	return platform === "win32" && code >= 0x2018 && code <= 0x201b;
}

export function isSafeDropPath(path: string, platform: HostPlatform | null): boolean {
	if (path === "") return false;
	for (let index = 0; index < path.length; index += 1) {
		if (isUnsafeCode(path.charCodeAt(index), platform)) return false;
	}
	return true;
}

export function writePathDrag(
	dataTransfer: DataTransfer,
	items: readonly PathDragItem[],
	dragEnd: Pick<EventTarget, "addEventListener"> = document,
): void {
	activeNonce = crypto.randomUUID();
	dragEnd.addEventListener("dragend", clearActiveDrag, { capture: true, once: true });
	dataTransfer.setData(PATH_DRAG_MIME, JSON.stringify({ nonce: activeNonce, items }));
	dataTransfer.setData("text/plain", items.map((item) => item.path).join("\n"));
	dataTransfer.effectAllowed = "copy";
}

export function parsePathDrag(raw: string, nonce: string | null): PathDragItem[] {
	if (nonce === null) return [];
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return [];
	}
	if (typeof value !== "object" || value === null) return [];
	const items = Reflect.get(value, "items");
	if (Reflect.get(value, "nonce") !== nonce || !Array.isArray(items)) return [];
	if (!items.every(isPathDragItem) || items.length === 0) return [];
	return items.map(({ workspaceId, path, isDir }) => ({ workspaceId, path, isDir }));
}

export function readPathDrag(
	dataTransfer: DataTransfer,
	context: PathDragContext,
): ResolvedPathDrag[] {
	const resolved: ResolvedPathDrag[] = [];
	for (const item of parsePathDrag(dataTransfer.getData(PATH_DRAG_MIME), activeNonce)) {
		const root = context.rootOf(item.workspaceId);
		if (!root || !isContainedRelative(item.path)) continue;
		resolved.push({ ...item, absPath: absolutePath(root, item.path, context.platform) });
	}
	return resolved;
}

export function hasPathDrag(types: readonly string[]): boolean {
	return activeNonce !== null && types.includes(PATH_DRAG_MIME);
}

function quotePath(path: string, platform: HostPlatform | null): string {
	return platform === "win32"
		? `'${path.replaceAll("'", "''")}'`
		: `'${path.replaceAll("'", "'\\''")}'`;
}

export function terminalPathsText(
	absPaths: readonly string[],
	platform: HostPlatform | null,
): DropText {
	const safe = absPaths.filter((path) => isSafeDropPath(path, platform));
	const refused = absPaths.length - safe.length;
	if (safe.length === 0) return { text: "", refused };
	return { text: `${safe.map((path) => quotePath(path, platform)).join(" ")} `, refused };
}

function relativeInside(
	root: string,
	absPath: string,
	platform: HostPlatform | null,
): string | null {
	const win = platform === "win32";
	const normalize = (value: string) => (win ? value.replaceAll("\\", "/") : value);
	const base = `${normalize(root).replace(/\/+$/, "")}/`;
	const target = normalize(absPath);
	const inside = win
		? target.toLowerCase().startsWith(base.toLowerCase())
		: target.startsWith(base);
	const rest = inside ? target.slice(base.length) : "";
	return rest === "" ? null : rest;
}

export function editorPathsText(
	absPaths: readonly string[],
	root: string | undefined,
	platform: HostPlatform | null,
): DropText {
	const lines: string[] = [];
	for (const absPath of absPaths) {
		if (!isSafeDropPath(absPath, platform)) continue;
		lines.push((root ? relativeInside(root, absPath, platform) : null) ?? absPath);
	}
	return { text: lines.join("\n"), refused: absPaths.length - lines.length };
}
