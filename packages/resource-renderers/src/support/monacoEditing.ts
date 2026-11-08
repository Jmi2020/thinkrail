import type { editor } from "monaco-editor/editor/editor.api.js";
import * as monaco from "monaco-editor/editor/editor.api.js";
import { PathsDropEvent, type ResourceDrop } from "../registry";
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

function insertTextAt(
	codeEditor: editor.IStandaloneCodeEditor,
	position: monaco.IPosition,
	text: string,
): void {
	if (text === "") return;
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
}

export function attachTextDrop(
	codeEditor: editor.IStandaloneCodeEditor,
	container: HTMLElement,
	current: () => ResourceDrop | undefined,
): () => void {
	let attached = true;
	const insertAtClientPoint = (clientX: number, clientY: number) => {
		const model = codeEditor.getModel();
		const position = codeEditor.getTargetAtClientPoint(clientX, clientY)?.position;
		return (text: string | null) => {
			if (!attached || text === null || !model || !position || codeEditor.getModel() !== model) {
				return;
			}
			insertTextAt(codeEditor, model.validatePosition(position), text);
		};
	};
	const onDragOver = (event: DragEvent) => {
		const drop = current();
		if (!drop || !event.dataTransfer || !drop.accepts(event.dataTransfer.types)) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = "copy";
	};
	const insertWhenReady = (
		insert: (text: string | null) => void,
		text: string | null | Promise<string | null>,
	) => {
		if (typeof text === "string" || text === null) insert(text);
		else void text.then(insert, () => {});
	};
	const onDrop = (event: DragEvent) => {
		const drop = current();
		if (!drop || !event.dataTransfer || !drop.accepts(event.dataTransfer.types)) return;
		event.preventDefault();
		event.stopPropagation();
		insertWhenReady(
			insertAtClientPoint(event.clientX, event.clientY),
			drop.text(event.dataTransfer),
		);
	};
	const onPathsDrop = (event: Event) => {
		const drop = current();
		if (!(event instanceof PathsDropEvent) || !drop?.paths) return;
		event.preventDefault();
		event.stopPropagation();
		insertWhenReady(insertAtClientPoint(event.clientX, event.clientY), drop.paths(event.paths));
	};
	container.addEventListener("dragover", onDragOver, true);
	container.addEventListener("drop", onDrop, true);
	container.addEventListener(PathsDropEvent.type, onPathsDrop, true);
	return () => {
		attached = false;
		container.removeEventListener("dragover", onDragOver, true);
		container.removeEventListener("drop", onDrop, true);
		container.removeEventListener(PathsDropEvent.type, onPathsDrop, true);
	};
}
