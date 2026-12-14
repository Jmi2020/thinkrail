import type { ExtensionCommand } from "@thinkrail/extension-api/web";

export const OPEN_TODOS = "pm.openTodos";

/** Opens "Your to-dos" from anywhere: ⌃⌥P / Ctrl+Alt+P (P for PM). */
export const OPEN_TODOS_COMMAND: ExtensionCommand = {
	id: OPEN_TODOS,
	title: "pm.keys.openTodos",
	chords: [{ code: "KeyP", key: "P", ctrl: true, alt: true }],
};
