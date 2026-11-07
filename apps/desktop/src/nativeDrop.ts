import type { NativeDropBridge } from "@thinkrail/contracts";
import { prependPreloadGlobal } from "./preloadGlobals";

export const NATIVE_DROP_GLOBAL = "__THINKRAIL_NATIVE_DROP__";
export const DROP_PROBE_GLOBAL = "__THINKRAIL_DROP_PROBE__";

const READ_WINDOW_MS = 2000;
const MAX_PROBE_TEXT = 16 * 1024;
const MAX_PROBE_NAMES = 256;
const MAX_PROBE_ENTRIES = 20;

type DropTarget = Pick<EventTarget, "addEventListener">;

export interface DropProbeDrop {
	types: string[];
	uriList: string;
	text: string;
	names: string[];
}

export type DropProbeRead = { paths: string[] } | { error: string };

export interface DropProbeDocument {
	drops: (DropProbeDrop & { at: string })[];
	reads: (DropProbeRead & { at: string })[];
}

function transferOf(event: Event): DataTransfer | null {
	return (event as DragEvent).dataTransfer ?? null;
}

export function createNativeDropBridge(
	target: DropTarget,
	read: () => Promise<string[]>,
	now: () => number = () => performance.now(),
): NativeDropBridge {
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
	});
}

function boundText(value: string): string {
	return value.slice(0, MAX_PROBE_TEXT);
}

function boundDrop(drop: DropProbeDrop): DropProbeDrop {
	return {
		types: drop.types.slice(0, MAX_PROBE_NAMES).map(boundText),
		uriList: boundText(drop.uriList),
		text: boundText(drop.text),
		names: drop.names.slice(0, MAX_PROBE_NAMES).map(boundText),
	};
}

export function installDropProbe(target: DropTarget, send: (drop: DropProbeDrop) => void): void {
	target.addEventListener(
		"dragover",
		(event) => {
			const types = transferOf(event)?.types ?? [];
			if (types.includes("Files") || types.includes("text/uri-list")) event.preventDefault();
		},
		true,
	);
	target.addEventListener(
		"drop",
		(event) => {
			const transfer = transferOf(event);
			if (!transfer) return;
			send(
				boundDrop({
					types: [...transfer.types],
					uriList: transfer.getData("text/uri-list"),
					text: transfer.getData("text/plain"),
					names: Array.from(transfer.files, (file) => file.name),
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
	const text = Reflect.get(payload, "text");
	const names = Reflect.get(payload, "names");
	if (!isStringArray(types) || !isStringArray(names)) return null;
	if (typeof uriList !== "string" || typeof text !== "string") return null;
	return boundDrop({ types, uriList, text, names });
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
