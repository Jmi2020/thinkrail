import {
	MAX_DROPPED_PATHS,
	type NativeDropBridge,
	type NativeFileDrop,
	type NativeFileDrops,
} from "@thinkrail/contracts";
import { prependPreloadGlobal } from "./preloadGlobals";

export const NATIVE_DROP_GLOBAL = "__THINKRAIL_NATIVE_DROP__";
export const DROP_PROBE_GLOBAL = "__THINKRAIL_DROP_PROBE__";
export const NATIVE_FILE_DROPS_GLOBAL = "__THINKRAIL_NATIVE_FILE_DROPS__";

const READ_WINDOW_MS = 2000;
const FILE_DROP_INTERVAL_MS = 250;
const MAX_PROBE_TEXT = 16 * 1024;
const MAX_PROBE_NAMES = 256;
const MAX_PROBE_ENTRIES = 20;

type DropTarget = Pick<EventTarget, "addEventListener">;

export interface DropProbeDrop {
	types: string[];
	uriList: string;
	textLength: number;
	names: string[];
	target: string | null;
}

export type DropProbeRead = { changeCount: number; paths: string[] } | { error: string };

export interface DropProbeDocument {
	drops: (DropProbeDrop & { at: string })[];
	reads: (DropProbeRead & { at: string })[];
}

function transferOf(event: Event): DataTransfer | null {
	return (event as DragEvent).dataTransfer ?? null;
}

function carriesFilesOrUris(types: readonly string[]): boolean {
	return types.includes("Files") || types.includes("text/uri-list");
}

function testIdOf(target: EventTarget | null): string | null {
	if (!target || typeof Reflect.get(target, "closest") !== "function") return null;
	return (target as Element).closest("[data-testid]")?.getAttribute("data-testid") ?? null;
}

export function createNativeDropBridge(
	target: DropTarget,
	read: () => Promise<string[]>,
	subscribeFileDrops: (listener: (drop: NativeFileDrop) => void) => () => void,
	nativeFileDrops: NativeFileDrops | null,
	now: () => number = () => performance.now(),
): NativeDropBridge {
	if (nativeFileDrops) {
		return Object.freeze({
			readDroppedPaths: () => Promise.resolve([]),
			subscribeFileDrops,
			nativeFileDrops: Object.freeze({ stagingDirectory: nativeFileDrops.stagingDirectory }),
		});
	}
	let armedAt: number | null = null;
	target.addEventListener(
		"drop",
		(event) => {
			if (event.isTrusted && transferOf(event)?.types.includes("Files")) armedAt = now();
		},
		true,
	);
	return Object.freeze({
		readDroppedPaths: () => {
			const armed = armedAt !== null && now() - armedAt <= READ_WINDOW_MS;
			armedAt = null;
			return armed ? read() : Promise.resolve([]);
		},
		subscribeFileDrops,
	});
}

export function readNativeFileDrops(value: unknown): NativeFileDrops | null {
	if (typeof value !== "object" || value === null) return null;
	const stagingDirectory = Reflect.get(value, "stagingDirectory");
	return typeof stagingDirectory === "string" && stagingDirectory.startsWith("/")
		? { stagingDirectory }
		: null;
}

export function injectNativeFileDrops(preloadSource: string, drops: NativeFileDrops): string {
	return prependPreloadGlobal(preloadSource, NATIVE_FILE_DROPS_GLOBAL, drops);
}

export function readFileDropDetail(detail: unknown): NativeFileDrop | null {
	if (typeof detail !== "object" || detail === null) return null;
	const paths = Reflect.get(detail, "paths");
	const skipped = Reflect.get(detail, "skipped");
	const truncated = Reflect.get(detail, "truncated");
	const x = Reflect.get(detail, "x");
	const y = Reflect.get(detail, "y");
	if (!Array.isArray(paths)) return null;
	if (!paths.every((path) => typeof path === "string" && path.startsWith("/"))) return null;
	if (!Number.isSafeInteger(skipped) || skipped < 0 || typeof truncated !== "boolean") return null;
	if (typeof x !== "number" || typeof y !== "number") return null;
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	const tooMany = truncated || paths.length > MAX_DROPPED_PATHS;
	if (!tooMany && paths.length === 0 && skipped === 0) return null;
	return { paths: tooMany ? [] : [...paths], skipped, tooMany, x, y };
}

export function createFileDropForwarder(
	send: (drop: NativeFileDrop) => void,
	now: () => number = () => performance.now(),
): (detail: unknown) => void {
	let lastSentAt = Number.NEGATIVE_INFINITY;
	return (detail) => {
		const drop = readFileDropDetail(detail);
		if (!drop || now() - lastSentAt < FILE_DROP_INTERVAL_MS) return;
		lastSentAt = now();
		send(drop);
	};
}

function boundText(value: string): string {
	return value.slice(0, MAX_PROBE_TEXT);
}

function boundDrop(drop: DropProbeDrop): DropProbeDrop {
	return {
		types: drop.types.slice(0, MAX_PROBE_NAMES).map(boundText),
		uriList: boundText(drop.uriList),
		textLength: drop.textLength,
		names: drop.names.slice(0, MAX_PROBE_NAMES).map(boundText),
		target: drop.target === null ? null : boundText(drop.target),
	};
}

export function installDropProbe(target: DropTarget, send: (drop: DropProbeDrop) => void): void {
	target.addEventListener(
		"dragover",
		(event) => {
			if (carriesFilesOrUris(transferOf(event)?.types ?? [])) event.preventDefault();
		},
		true,
	);
	target.addEventListener(
		"drop",
		(event) => {
			const transfer = transferOf(event);
			if (!transfer || !carriesFilesOrUris(transfer.types)) return;
			send(
				boundDrop({
					types: [...transfer.types],
					uriList: transfer.getData("text/uri-list"),
					textLength: transfer.getData("text/plain").length,
					names: Array.from(transfer.files, (file) => file.name),
					target: testIdOf(event.target),
				}),
			);
		},
		true,
	);
}

export function injectDropProbe(preloadSource: string): string {
	return prependPreloadGlobal(preloadSource, DROP_PROBE_GLOBAL, true);
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

export function readDropProbeDrop(payload: unknown): DropProbeDrop | null {
	if (typeof payload !== "object" || payload === null) return null;
	const types = Reflect.get(payload, "types");
	const uriList = Reflect.get(payload, "uriList");
	const textLength = Reflect.get(payload, "textLength");
	const names = Reflect.get(payload, "names");
	const target = Reflect.get(payload, "target");
	if (!isStringArray(types) || !isStringArray(names)) return null;
	if (typeof uriList !== "string" || !Number.isSafeInteger(textLength) || textLength < 0)
		return null;
	if (target !== null && typeof target !== "string") return null;
	return boundDrop({ types, uriList, textLength, names, target });
}

export function createDropProbeLog(
	write: (document: DropProbeDocument) => void,
	now: () => string = () => new Date().toISOString(),
): { recordDrop(payload: unknown): void; recordRead(read: DropProbeRead): void } {
	const document: DropProbeDocument = { drops: [], reads: [] };
	const push = <T>(entries: T[], entry: T) => {
		entries.push(entry);
		entries.splice(0, Math.max(0, entries.length - MAX_PROBE_ENTRIES));
		write(document);
	};
	return {
		recordDrop: (payload) => {
			const drop = readDropProbeDrop(payload);
			if (drop) push(document.drops, { at: now(), ...drop });
		},
		recordRead: (read) => push(document.reads, { at: now(), ...read }),
	};
}
