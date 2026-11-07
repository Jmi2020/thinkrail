const TIMEOUT_MS = 3000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_PATHS = 256;
const MIN_SPAWN_INTERVAL_MS = 500;

export const DRAG_PASTEBOARD_SCRIPT = `ObjC.import('AppKit');
var board = $.NSPasteboard.pasteboardWithName($.NSPasteboardNameDrag);
var changeCount = Number(board.changeCount);
var urls = board.readObjectsForClassesOptions(
  $([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true })
);
var paths = [];
if (urls) {
  for (var i = 0; i < urls.count; i++) {
    var url = urls.objectAtIndex(i);
    if (url.isFileURL) paths.push(ObjC.unwrap(url.path));
  }
}
JSON.stringify({ changeCount: changeCount, paths: paths });`;

export type DragPasteboardErrorCode =
	| "DRAG_PASTEBOARD_TIMEOUT"
	| "DRAG_PASTEBOARD_OUTPUT_LIMIT"
	| "DRAG_PASTEBOARD_COMMAND_FAILED"
	| "DRAG_PASTEBOARD_INVALID_RESPONSE"
	| "DRAG_PASTEBOARD_FILE_LIMIT";

export class DragPasteboardError extends Error {
	readonly code: DragPasteboardErrorCode;

	constructor(code: DragPasteboardErrorCode, cause?: unknown) {
		super("Could not read the drag pasteboard", cause === undefined ? undefined : { cause });
		this.name = "DragPasteboardError";
		this.code = code;
	}
}

export interface DragPasteboardSnapshot {
	changeCount: number;
	paths: string[];
}

export type DragPasteboardRun = DragPasteboardSnapshot | { error: unknown };

export interface CommandResult {
	exitCode: number | null;
	stdout: string;
}

export type CommandRunner = (
	command: readonly string[],
	limits: { timeoutMs: number; maxBytes: number },
) => Promise<CommandResult>;

const runBoundedCommand: CommandRunner = async (command, limits) => {
	const proc = Bun.spawn([...command], {
		stdin: "ignore",
		stdout: "pipe",
		stderr: "ignore",
		timeout: limits.timeoutMs,
		maxBuffer: limits.maxBytes,
		killSignal: "SIGKILL",
	});
	const [stdout] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
	return { exitCode: proc.exitCode, stdout };
};

export function parseDragPasteboardOutput(stdout: string): DragPasteboardSnapshot {
	let value: unknown;
	try {
		value = JSON.parse(stdout);
	} catch (error) {
		throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE", error);
	}
	if (typeof value !== "object" || value === null) {
		throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE");
	}
	const changeCount = Reflect.get(value, "changeCount");
	const entries = Reflect.get(value, "paths");
	if (!Number.isSafeInteger(changeCount) || changeCount < 0 || !Array.isArray(entries)) {
		throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE");
	}
	if (entries.length > MAX_PATHS) throw new DragPasteboardError("DRAG_PASTEBOARD_FILE_LIMIT");
	const paths: string[] = [];
	for (const entry of entries) {
		if (typeof entry !== "string" || !entry.startsWith("/") || /\p{Cc}/u.test(entry)) {
			throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE");
		}
		paths.push(entry);
	}
	return { changeCount, paths };
}

export async function readDragPasteboard(
	run: CommandRunner = runBoundedCommand,
): Promise<DragPasteboardSnapshot> {
	let result: CommandResult;
	try {
		result = await run(["/usr/bin/osascript", "-l", "JavaScript", "-e", DRAG_PASTEBOARD_SCRIPT], {
			timeoutMs: TIMEOUT_MS,
			maxBytes: MAX_OUTPUT_BYTES,
		});
	} catch (error) {
		throw new DragPasteboardError("DRAG_PASTEBOARD_COMMAND_FAILED", error);
	}
	if (Buffer.byteLength(result.stdout) > MAX_OUTPUT_BYTES) {
		throw new DragPasteboardError("DRAG_PASTEBOARD_OUTPUT_LIMIT");
	}
	if (result.exitCode === null) throw new DragPasteboardError("DRAG_PASTEBOARD_TIMEOUT");
	if (result.exitCode !== 0) throw new DragPasteboardError("DRAG_PASTEBOARD_COMMAND_FAILED");
	return parseDragPasteboardOutput(result.stdout);
}

export function createDroppedPathsReader(
	options: {
		platform?: NodeJS.Platform;
		read?: () => Promise<DragPasteboardSnapshot>;
		now?: () => number;
		sleep?: (ms: number) => Promise<unknown>;
		onRun?: (run: DragPasteboardRun) => void;
	} = {},
): () => Promise<string[]> {
	if ((options.platform ?? process.platform) !== "darwin") return async () => [];
	const read = options.read ?? (() => readDragPasteboard());
	const now = options.now ?? (() => performance.now());
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	let lastSpawnAt = Number.NEGATIVE_INFINITY;
	let served: number | null = null;
	let inFlight: Promise<DragPasteboardSnapshot | null> | null = null;
	const runOnce = async (): Promise<DragPasteboardSnapshot | null> => {
		const wait = lastSpawnAt + MIN_SPAWN_INTERVAL_MS - now();
		if (wait > 0) await sleep(wait);
		lastSpawnAt = now();
		try {
			const snapshot = await read();
			options.onRun?.(snapshot);
			return snapshot;
		} catch (error) {
			options.onRun?.({ error });
			return null;
		}
	};
	return async () => {
		if (!inFlight) {
			const current = runOnce();
			inFlight = current;
			void current.finally(() => {
				if (inFlight === current) inFlight = null;
			});
		}
		const snapshot = await inFlight;
		if (!snapshot || snapshot.changeCount === served) return [];
		served = snapshot.changeCount;
		return snapshot.paths;
	};
}
