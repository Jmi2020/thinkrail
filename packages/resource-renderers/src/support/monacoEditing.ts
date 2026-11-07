import type { editor } from "monaco-editor/editor/editor.api.js";
import * as monaco from "monaco-editor/editor/editor.api.js";
import type { ResourceDrop } from "../registry";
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

export function insertTextAtClientPoint(
	codeEditor: editor.IStandaloneCodeEditor,
	point: { x: number; y: number },
	text: string,
): boolean {
	const position = codeEditor.getTargetAtClientPoint(point.x, point.y)?.position;
	if (!position || text === "") return false;
	const range = new monaco.Range(
		position.lineNumber,
		position.column,
		position.lineNumber,
		position.column,
	);
	const lines = text.split("\n");
	const last = lines[lines.length - 1] ?? "";
	const caret = new monaco.Selection(
		position.lineNumber + lines.length - 1,
		(lines.length === 1 ? position.column : 1) + last.length,
		position.lineNumber + lines.length - 1,
		(lines.length === 1 ? position.column : 1) + last.length,
	);
	codeEditor.pushUndoStop();
	codeEditor.executeEdits("thinkrail.drop", [{ range, text, forceMoveMarkers: true }], [caret]);
	codeEditor.pushUndoStop();
	codeEditor.focus();
	return true;
}

export function attachTextDrop(
	codeEditor: editor.IStandaloneCodeEditor,
	container: HTMLElement,
	current: () => ResourceDrop | undefined,
): () => void {
	const onDragOver = (event: DragEvent) => {
		const drop = current();
		if (!drop || !event.dataTransfer || !drop.accepts(event.dataTransfer.types)) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = "copy";
	};
	const onDrop = (event: DragEvent) => {
		const drop = current();
		if (!drop || !event.dataTransfer || !drop.accepts(event.dataTransfer.types)) return;
		event.preventDefault();
		event.stopPropagation();
		const text = drop.text(event.dataTransfer);
		if (text !== null) {
			insertTextAtClientPoint(codeEditor, { x: event.clientX, y: event.clientY }, text);
		}
	};
	container.addEventListener("dragover", onDragOver, true);
	container.addEventListener("drop", onDrop, true);
	return () => {
		container.removeEventListener("dragover", onDragOver, true);
		container.removeEventListener("drop", onDrop, true);
	};
}
