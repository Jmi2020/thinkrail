import type { editor, IDisposable } from "monaco-editor/editor/editor.api.js";
import * as monaco from "monaco-editor/editor/editor.api.js";
import type { ResourceEditing } from "../registry";

const EDITABLE_CONTEXT = "thinkrailFileEditable";

export interface FileEditingSession {
	setEditable(editable: boolean): void;
	restore(draft: string | undefined): void;
	sync(text: string, appliedText: string, draft: string | undefined): void;
	dispose(): void;
}

export function attachFileEditing(
	codeEditor: editor.IStandaloneCodeEditor,
	options: { editable: boolean; saveLabel: string; editing: () => ResourceEditing | undefined },
): FileEditingSession {
	const editable = codeEditor.createContextKey(EDITABLE_CONTEXT, options.editable);
	let savedVersion: number | null = null;
	let reported: string | undefined;
	let quiet = false;
	const quietly = (change: () => void) => {
		quiet = true;
		try {
			change();
		} finally {
			quiet = false;
		}
	};
	let changes: IDisposable | null = null;
	const watch = (model: editor.ITextModel) => {
		changes?.dispose();
		changes = model.onDidChangeContent(() => {
			if (quiet) return;
			reported = model.getAlternativeVersionId() === savedVersion ? undefined : model.getValue();
			options.editing()?.onDraft(reported ?? null);
		});
	};
	const save = codeEditor.addAction({
		id: "thinkrail.saveFile",
		label: options.saveLabel,
		keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
		precondition: EDITABLE_CONTEXT,
		run: (target) => {
			const model = target.getModel();
			if (model) options.editing()?.onSave(model.getValue());
		},
	});
	return {
		setEditable: (value) => editable.set(value),
		restore(draft) {
			const model = codeEditor.getModel();
			if (!model) return;
			watch(model);
			savedVersion = model.getAlternativeVersionId();
			reported = draft;
			if (draft === undefined) return;
			quietly(() => {
				model.pushEditOperations(
					[],
					[{ range: model.getFullModelRange(), text: draft }],
					() => null,
				);
				model.pushStackElement();
			});
		},
		sync(text, appliedText, draft) {
			const model = codeEditor.getModel();
			if (!model) return;
			if (draft === undefined) {
				const behind = reported === undefined ? text !== appliedText : model.getValue() !== text;
				if (behind) quietly(() => model.setValue(text));
				savedVersion = model.getAlternativeVersionId();
			} else if (text !== appliedText) {
				savedVersion = null;
			}
			reported = draft;
		},
		dispose() {
			changes?.dispose();
			save.dispose();
		},
	};
}
