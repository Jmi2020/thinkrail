import type { platformFamily } from "@/lib";

const IME_SENTINEL_KEYCODE = 229;
const SHIFT_ENTER_SEQUENCE = "\x1b\r";

export type TerminalKeyEvent = Pick<
	KeyboardEvent,
	"type" | "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"
>;

export type TerminalKeyAction = "copy" | "swallow";

/** `write` goes straight to the PTY; `input` goes through `term.input`, so xterm scrolls to the prompt and
 * clears the selection as it does for typed input. */
export type TerminalKeyDecision = TerminalKeyAction | { write: string } | { input: string } | null;

/**
 * Shift+Enter as a soft newline: the bytes a Shift+Enter key event should send so a TUI (an agent's prompt,
 * an editor) can tell it from Enter, or null to leave the key to xterm, which sends a plain CR.
 * Called for keydown and keypress alike; only the modifiers and `key` matter here.
 */
export function shiftEnterInput(event: TerminalKeyEvent): string | null {
	// Exactly Shift+Enter: Ctrl/Alt chords keep xterm's own encoding (Alt's ESC prefix), Cmd/Meta belongs to
	// the app. `key` (not `code`) so the numpad Enter counts too.
	if (event.key !== "Enter" || !event.shiftKey) return null;
	if (event.ctrlKey || event.altKey || event.metaKey) return null;
	// ESC CR: the "insert newline" agent CLIs read without negotiating the kitty keyboard protocol, which
	// xterm.js does not speak (so CSI 13;2u would reach most TUIs as stray text).
	return SHIFT_ENTER_SEQUENCE;
}

export function terminalKeyAction(
	event: TerminalKeyEvent,
	platform: ReturnType<typeof platformFamily>,
	hasSelection: boolean,
): TerminalKeyAction | null {
	if (event.type !== "keydown" || event.altKey || event.metaKey) return null;
	if (platform !== "apple" && event.ctrlKey && event.shiftKey && event.code === "KeyC") {
		return hasSelection ? "copy" : "swallow";
	}
	return null;
}

// xterm #6065: an active IME reports keyCode 229, so xterm's chord table drops Ctrl+<letter>/Escape — see panels/SPEC.md.
function imeControlBytes(event: TerminalKeyEvent): string | null {
	if (event.altKey || event.metaKey) return null;
	if (event.code === "Escape") return "\x1b";
	if (!event.ctrlKey) return null;
	const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
	return letter ? String.fromCharCode(letter.charCodeAt(0) - 64) : null;
}

export function terminalKeyDecision(
	event: TerminalKeyEvent & Pick<KeyboardEvent, "keyCode" | "isComposing">,
	platform: ReturnType<typeof platformFamily>,
	hasSelection: boolean,
): TerminalKeyDecision {
	if (event.isComposing) return null;
	if (event.type === "keydown" || event.type === "keypress") {
		const soft = shiftEnterInput(event);
		// The keypress xterm would turn into CR is swallowed so only the soft newline reaches the shell.
		if (soft !== null) return event.type === "keydown" ? { input: soft } : "swallow";
	}
	const action = terminalKeyAction(event, platform, hasSelection);
	if (action !== null) return action;
	if (event.type !== "keydown" || event.keyCode !== IME_SENTINEL_KEYCODE) return null;
	const bytes = imeControlBytes(event);
	return bytes === null ? null : { write: bytes };
}
