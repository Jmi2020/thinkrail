import type { editor } from "monaco-editor/editor/editor.api.js";
import * as monaco from "monaco-editor/editor/editor.api.js";
import { holdEditingSession } from "./editingSessions";
import { createFileEditSession, type FileEditSession } from "./fileEditSession";
import { createSessionModel } from "./monacoSetup";

const EDITABLE_CONTEXT = "thinkrailFileEditable";

interface HeldModel {
	model: editor.ITextModel;
	session: FileEditSession;
}

const models = new Map<string, HeldModel>();

export function acquireEditSession(key: string, path: string, text: string): HeldModel {
	const existing = models.get(key);
	if (existing) return existing;
	const model = createSessionModel(path, text);
	const session = createFileEditSession(
		{
			text: () => model.getValue(undefined, true),
			version: () => model.getAlternativeVersionId(),
			replace: (next) => model.setValue(next),
			onChange: (listener) => model.onDidChangeContent(listener),
		},
		text,
	);
	const held = { model, session };
	models.set(key, held);
	holdEditingSession(key, session, () => {
		models.delete(key);
		session.dispose();
		model.dispose();
	});
	return held;
}

export function attachSaveAction(
	codeEditor: editor.IStandaloneCodeEditor,
	options: { editable: boolean; label: string; save: () => void },
): { setEditable(editable: boolean): void; dispose(): void } {
	const editable = codeEditor.createContextKey(EDITABLE_CONTEXT, options.editable);
	const action = codeEditor.addAction({
		id: "thinkrail.saveFile",
		label: options.label,
		keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
		precondition: EDITABLE_CONTEXT,
		run: options.save,
	});
	return { setEditable: (value) => editable.set(value), dispose: () => action.dispose() };
}
