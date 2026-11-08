import {
	type HostPlatform,
	MAX_DROPPED_PATHS,
	type NativeDropBridge,
	type NativeFileDrop,
} from "@thinkrail/contracts";
import { PathsDropEvent } from "@thinkrail/resource-renderers";

const FILES_TYPE = "Files";
const URI_LIST_TYPE = "text/uri-list";
const NATIVE_DROP_GLOBAL = "__THINKRAIL_NATIVE_DROP__";

export interface OsDrop {
	uriList: string;
	names: string[];
}

export function hasOsFileDrag(types: readonly string[]): boolean {
	return types.includes(FILES_TYPE);
}

export function readOsDrop(dataTransfer: DataTransfer): OsDrop {
	return {
		uriList: dataTransfer.getData(URI_LIST_TYPE),
		names: Array.from(dataTransfer.files, (file) => file.name),
	};
}

function fileUriPath(uri: string, platform: HostPlatform | null): string | null {
	let url: URL;
	try {
		url = new URL(uri);
	} catch {
		return null;
	}
	if (url.protocol !== "file:" || url.search !== "" || url.hash !== "") return null;
	if (url.hostname !== "" && url.hostname.toLowerCase() !== "localhost") return null;
	let path: string;
	try {
		path = decodeURIComponent(url.pathname);
	} catch {
		return null;
	}
	if (platform !== "win32") return path;
	const drive = /^\/([A-Za-z]:)(\/.*)?$/.exec(path);
	return drive ? `${drive[1]}${(drive[2] ?? "/").replaceAll("/", "\\")}` : null;
}

function uriEntries(uriList: string): string[] {
	return uriList
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((entry) => entry !== "" && !entry.startsWith("#"));
}

export function fileUriPaths(uriList: string, platform: HostPlatform | null): string[] {
	const paths: string[] = [];
	for (const entry of uriEntries(uriList)) {
		const path = fileUriPath(entry, platform);
		if (path !== null) paths.push(path);
	}
	return paths.length > MAX_DROPPED_PATHS ? [] : paths;
}

function isWebContentDrop(uriList: string): boolean {
	const entries = uriEntries(uriList);
	return entries.length > 0 && entries.every((entry) => !/^file:/i.test(entry));
}

function basename(path: string): string {
	const trimmed = path.replace(/[/\\]+$/, "");
	return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
}

export function matchesDroppedNames(paths: readonly string[], names: readonly string[]): boolean {
	if (paths.length === 0 || paths.length !== names.length) return false;
	const remaining = new Map<string, number>();
	for (const name of names) {
		const key = name.normalize("NFC");
		remaining.set(key, (remaining.get(key) ?? 0) + 1);
	}
	for (const path of paths) {
		const key = basename(path).normalize("NFC");
		const count = remaining.get(key) ?? 0;
		if (count === 0) return false;
		remaining.set(key, count - 1);
	}
	return true;
}

function isAbsoluteClientPath(path: string, platform: HostPlatform | null): boolean {
	return platform === "win32" ? /^(?:[A-Za-z]:\\|\\\\[^\\])/.test(path) : path.startsWith("/");
}

export function nativeDropPaths(value: unknown, platform: HostPlatform | null): string[] {
	if (!Array.isArray(value) || value.length > MAX_DROPPED_PATHS) return [];
	const paths: string[] = [];
	for (const entry of value) {
		if (typeof entry !== "string" || !isAbsoluteClientPath(entry, platform)) return [];
		paths.push(entry);
	}
	return paths;
}

export function readNativeDropBridge(
	value: unknown = Reflect.get(globalThis, NATIVE_DROP_GLOBAL),
): NativeDropBridge | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	return typeof Reflect.get(value, "readDroppedPaths") === "function"
		? (value as NativeDropBridge)
		: null;
}

export function nativeDropStaging(bridge: NativeDropBridge | null): string | null {
	const drops: unknown = bridge?.nativeFileDrops;
	if (typeof drops !== "object" || drops === null) return null;
	const directory = Reflect.get(drops, "stagingDirectory");
	if (typeof directory !== "string") return null;
	const trimmed = directory.replace(/\/+$/, "");
	return trimmed.startsWith("/") ? trimmed : null;
}

function pushesEveryFileDrop(
	platform: HostPlatform | null,
	bridge: NativeDropBridge | null,
): boolean {
	if (typeof bridge?.subscribeFileDrops !== "function") return false;
	return platform === "linux" || nativeDropStaging(bridge) !== null;
}

export function isStagedDropPath(path: string, stagingDirectory: string): boolean {
	return path.startsWith(`${stagingDirectory}/`) && !path.split("/").includes("..");
}

export async function adoptStagedDropPaths(
	paths: readonly string[],
	stagingDirectory: string | null,
	adopt: (staged: string[]) => Promise<unknown>,
): Promise<string[] | null> {
	const staged =
		stagingDirectory === null
			? []
			: paths.filter((path) => isStagedDropPath(path, stagingDirectory));
	if (staged.length === 0) return [...paths];
	let answer: unknown;
	try {
		answer = await adopt(staged);
	} catch {
		return null;
	}
	const adopted =
		typeof answer === "object" && answer !== null ? Reflect.get(answer, "paths") : null;
	if (!Array.isArray(adopted) || adopted.length !== staged.length) return null;
	if (!adopted.every((path) => typeof path === "string" && path.startsWith("/"))) return null;
	const moved = new Map(staged.map((path, index) => [path, adopted[index] as string]));
	return paths.map((path) => moved.get(path) ?? path);
}

export async function resolveOsDropPaths(
	drop: OsDrop,
	platform: HostPlatform | null,
	bridge: NativeDropBridge | null,
): Promise<string[] | null> {
	if (pushesEveryFileDrop(platform, bridge)) return null;
	const fromUris = fileUriPaths(drop.uriList, platform);
	if (fromUris.length > 0) return fromUris;
	if (isWebContentDrop(drop.uriList)) return null;
	if (drop.names.length === 0 || !bridge) return [];
	let answer: unknown;
	try {
		answer = await bridge.readDroppedPaths();
	} catch {
		return [];
	}
	const paths = nativeDropPaths(answer, platform);
	return matchesDroppedNames(paths, drop.names) ? paths : [];
}

export function readNativeFileDrop(
	value: unknown,
	platform: HostPlatform | null,
): NativeFileDrop | null {
	if (typeof value !== "object" || value === null) return null;
	const raw = Reflect.get(value, "paths");
	const skipped = Reflect.get(value, "skipped");
	const tooMany = Reflect.get(value, "tooMany");
	const x = Reflect.get(value, "x");
	const y = Reflect.get(value, "y");
	if (typeof x !== "number" || typeof y !== "number") return null;
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	if (!Number.isSafeInteger(skipped) || skipped < 0 || typeof tooMany !== "boolean") return null;
	if (!Array.isArray(raw)) return null;
	const paths = nativeDropPaths(raw, platform);
	if (paths.length !== raw.length) return null;
	if (paths.length === 0 && skipped === 0 && !tooMany) return null;
	return { paths, skipped, tooMany, x, y };
}

export function dispatchNativeFileDrop(
	drop: NativeFileDrop,
	elementAt: (x: number, y: number) => Element | null,
): boolean {
	const target = elementAt(drop.x, drop.y);
	if (!target) return false;
	const event = new PathsDropEvent(drop.paths, drop.x, drop.y);
	target.dispatchEvent(event);
	return event.defaultPrevented;
}

export type NativeFileDropNotice = { kind: "unavailable" } | { kind: "unresolved"; count: number };

export function nativeFileDropNotice(drop: NativeFileDrop): NativeFileDropNotice | null {
	if (drop.tooMany) return { kind: "unavailable" };
	return drop.skipped > 0 ? { kind: "unresolved", count: drop.skipped } : null;
}

export function subscribeNativeFileDrops(
	bridge: NativeDropBridge | null,
	platform: () => HostPlatform | null,
	elementAt: (x: number, y: number) => Element | null,
	onClaimed: (drop: NativeFileDrop) => void,
): () => void {
	if (typeof bridge?.subscribeFileDrops !== "function") return () => {};
	return bridge.subscribeFileDrops((value) => {
		const drop = readNativeFileDrop(value, platform());
		if (drop && dispatchNativeFileDrop(drop, elementAt)) onClaimed(drop);
	});
}
