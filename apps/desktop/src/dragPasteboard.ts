const TIMEOUT_MS = 3000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_PATHS = 256;

export const DRAG_PASTEBOARD_SCRIPT = `ObjC.import('AppKit');
var urls = $.NSPasteboard.pasteboardWithName($.NSPasteboardNameDrag).readObjectsForClassesOptions(
  $([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true })
);
var paths = [];
if (urls) {
  for (var i = 0; i < urls.count; i++) {
    var url = urls.objectAtIndex(i);
    if (url.isFileURL) paths.push(ObjC.unwrap(url.path));
  }
}
JSON.stringify(paths);`;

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

export function parseDragPasteboardOutput(stdout: string): string[] {
	let value: unknown;
	try {
		value = JSON.parse(stdout);
	} catch (error) {
		throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE", error);
	}
	if (!Array.isArray(value)) throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE");
	if (value.length > MAX_PATHS) throw new DragPasteboardError("DRAG_PASTEBOARD_FILE_LIMIT");
	const paths: string[] = [];
	for (const entry of value) {
		if (typeof entry !== "string" || !entry.startsWith("/") || /\p{Cc}/u.test(entry)) {
			throw new DragPasteboardError("DRAG_PASTEBOARD_INVALID_RESPONSE");
		}
		paths.push(entry);
	}
	return paths;
}

export async function readDragPasteboardPaths(
	options: { platform?: NodeJS.Platform; run?: CommandRunner } = {},
): Promise<string[]> {
	if ((options.platform ?? process.platform) !== "darwin") return [];
	let result: CommandResult;
	try {
		result = await (options.run ?? runBoundedCommand)(
			["/usr/bin/osascript", "-l", "JavaScript", "-e", DRAG_PASTEBOARD_SCRIPT],
			{ timeoutMs: TIMEOUT_MS, maxBytes: MAX_OUTPUT_BYTES },
		);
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
