// Click files: one JSON file per panel action, written atomically into the extension's own folder, where the
// PM daemon reads it (and never modifies the folder). Matches the daemon's PanelResolution.

import { createHash, randomBytes } from "node:crypto";
import {
	closeSync,
	existsSync,
	fsyncSync,
	mkdirSync,
	openSync,
	renameSync,
	rmSync,
	writeSync,
} from "node:fs";
import { join } from "node:path";

export type ResolveAction = "done" | "dismiss" | "answer" | "reopen";
const ACTIONS = new Set<ResolveAction>(["done", "dismiss", "answer", "reopen"]);

export const MAX_ID = 256;
export const MAX_TEXT = 4000;
const NAME_TRIES = 8;

export type ClickField = "id" | "action" | "answer" | "note";

export class ClickError extends Error {
	readonly field: ClickField;
	constructor(field: ClickField, message: string) {
		super(message);
		this.name = "ClickError";
		this.field = field;
	}
}

/** True when the text contains a control character (U+0000–U+001F or U+007F). */
function hasControl(s: string): boolean {
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c < 0x20 || c === 0x7f) return true;
	}
	return false;
}

export function checkId(id: unknown): string {
	if (typeof id !== "string" || id.trim() === "" || id.length > MAX_ID || hasControl(id)) {
		throw new ClickError("id", "That to-do id isn't valid.");
	}
	return id;
}

/** Blank becomes null; longer than 4,000 characters is refused. */
export function checkText(field: "answer" | "note", v: unknown): string | null {
	if (v === undefined || v === null) return null;
	if (typeof v !== "string") throw new ClickError(field, `The ${field} must be text.`);
	if (v.length > MAX_TEXT)
		throw new ClickError(field, `The ${field} is longer than ${MAX_TEXT} characters.`);
	return v.trim() === "" ? null : v;
}

function utcStamp(d: Date): string {
	return d
		.toISOString()
		.replace(/[-:]/g, "")
		.replace(/\.\d{3}Z$/, "Z");
}

export interface ResolutionInput {
	todoId: string;
	action: ResolveAction;
	note?: string | null | undefined;
	answer?: string | null | undefined;
}

/** Write one resolution file; returns its id and time. Validates before writing anything. */
export function writeResolution(
	dir: string,
	input: ResolutionInput,
	now: Date = new Date(),
): { id: string; at: string } {
	const todoId = checkId(input.todoId);
	if (!ACTIONS.has(input.action)) throw new ClickError("action", "Unknown action.");
	const note = checkText("note", input.note);
	const answer = checkText("answer", input.answer);
	if (input.action === "answer" && answer === null)
		throw new ClickError("answer", "An answer needs some text.");
	mkdirSync(dir, { recursive: true });
	const at = now.toISOString();
	for (let attempt = 0; attempt < NAME_TRIES; attempt++) {
		const id = `${utcStamp(now)}-panel-${randomBytes(3).toString("hex")}`;
		const final = join(dir, `${id}.json`);
		if (existsSync(final)) continue;
		const tmp = join(dir, `.${id}.json.tmp`);
		const body = `${JSON.stringify({ v: 1, id, todo_id: todoId, action: input.action, note, answer: input.action === "answer" ? answer : null, at, by: "user:panel" })}\n`;
		let fd: number | undefined;
		try {
			fd = openSync(tmp, "wx");
			writeSync(fd, body);
			fsyncSync(fd);
			closeSync(fd);
			fd = undefined;
			renameSync(tmp, final);
			return { id, at };
		} catch (e) {
			if (fd !== undefined) closeSync(fd);
			rmSync(tmp, { force: true });
			if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
			throw e;
		}
	}
	throw new Error("Couldn't pick a free file name for the click.");
}

/** A short content hash: the first 16 hex characters of a SHA-1 of the JSON. */
export function contentStamp(value: unknown): string {
	return createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}
