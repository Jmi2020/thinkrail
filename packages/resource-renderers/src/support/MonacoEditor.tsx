import { useT } from "@thinkrail/locales/react";
import { onFontsChange } from "@thinkrail/ui/fonts";
import { readingCommand } from "@thinkrail/ui/reading";
import type { editor } from "monaco-editor/editor/editor.api.js";
import {
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type ResourceHost, useResourceHost, useResourcePreferences } from "../host";
import type { ResourceEditing, ResourceViewProps, SurfaceReview } from "../registry";
import type { FileEditSession } from "./fileEditSession";
import { MonacoReviewZones } from "./MonacoReviewZones";
import { acquireEditSession, attachSaveAction, attachTextDrop } from "./monacoEditing";
import { decorateEditorContextMenus } from "./monacoMenuIcons";
import {
	createFileEditor,
	disposeFileEditor,
	editorFont,
	ensureMonaco,
	fileEditorOptions,
	readCode,
	remeasureEditorFonts,
	revealLineNow,
	syncFileModel,
} from "./monacoSetup";
import { READER_SCOPE, useReaderKeys } from "./readingSurface";
import { focusCommentCardWhenRendered } from "./revealFocus";
import {
	applyReviewDecorations,
	attachReviewCommenting,
	attachReviewThreads,
	type MonacoReviewZoneState,
	type ReviewCommenting,
} from "./reviewWidgets";

function focusLine(review: SurfaceReview): number | null {
	const range = review.focus?.anchor.selectors.find((selector) => selector.kind === "lineRange");
	return range?.kind === "lineRange" ? range.startLine : null;
}

const NATIVE_READING_KEYS = new Set(["PageUp", "PageDown", "ArrowLeft", "ArrowRight"]);

function isEditorViewState(value: unknown): value is editor.ICodeEditorViewState {
	if (typeof value !== "object" || value === null) return false;
	return Array.isArray(Reflect.get(value, "cursorState")) && Reflect.has(value, "viewState");
}

export function warm(host: ResourceHost): void {
	ensureMonaco(host.code);
}

export default function MonacoEditor({
	resource,
	content,
	review,
	viewState,
	onViewState,
	reveal,
	onRevealHandled,
	editing,
}: ResourceViewProps) {
	const t = useT();
	const readerKeys = useReaderKeys();
	const { fileLineWidth, fileLineWidthBounded } = useResourcePreferences();
	ensureMonaco(useResourceHost().code);
	const scope = useId().replace(/[^\w-]/g, "");
	const path = resource.path;
	const text = content.kind === "text" ? content.text : "";
	const session = editing?.session;
	const editable = editing !== undefined;
	const commentLabels = {
		selection: t("review.widget.commentOnSelection"),
		line: t("viewer.code.commentOnLine"),
	};
	const commentBlock = editing?.dirty ? t("review.widget.saveToComment") : null;
	const saveLabel = t("panels.monacoSetup.save");
	const font = useSyncExternalStore(onFontsChange, editorFont);
	const options = fileEditorOptions(
		t,
		fileLineWidth,
		fileLineWidthBounded,
		resource.path,
		font,
		editable,
	);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const commentingRef = useRef<ReviewCommenting | null>(null);
	const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
	const sessionRef = useRef<FileEditSession | null>(null);
	const hostRef = useRef<ResourceEditing | null>(editing ?? null);
	const saveRef = useRef<ReturnType<typeof attachSaveAction> | null>(null);
	const threadsRef = useRef<ReturnType<typeof attachReviewThreads> | null>(null);
	const decorationsRef = useRef<string[]>([]);
	const freshMountRef = useRef(false);
	const appliedRef = useRef({ scope, path, text, session, options });
	const latestRef = useRef({
		scope,
		path,
		text,
		session,
		options,
		commentLabels,
		saveLabel,
		viewState,
		review,
		onViewState,
		readerKeys,
		editing,
	});
	const [reviewZones, setReviewZones] = useState<MonacoReviewZoneState>({
		threads: [],
		composer: null,
	});

	useLayoutEffect(() => {
		if (editing) hostRef.current = editing;
		latestRef.current = {
			scope,
			path,
			text,
			session,
			options,
			commentLabels,
			saveLabel,
			viewState,
			review,
			onViewState,
			readerKeys,
			editing,
		};
	});

	useLayoutEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const mount = latestRef.current;
		const held = mount.session ? acquireEditSession(mount.session, mount.path, mount.text) : null;
		const codeEditor = createFileEditor(container, mount, held?.model);
		if (held) {
			held.session.onDirtyChange((dirty) => hostRef.current?.onDirtyChange(dirty));
			held.session.syncSaved(mount.text);
			if (held.session.dirty !== mount.editing?.dirty) {
				hostRef.current?.onDirtyChange(held.session.dirty);
			}
		}
		const save = attachSaveAction(codeEditor, {
			editable: mount.editing !== undefined,
			label: mount.saveLabel,
			save: () => {
				const current = sessionRef.current;
				if (current) latestRef.current.editing?.onSave(current.text());
			},
		});
		editorRef.current = codeEditor;
		sessionRef.current = held?.session ?? null;
		saveRef.current = save;
		freshMountRef.current = true;
		appliedRef.current = {
			scope: mount.scope,
			path: mount.path,
			text: mount.text,
			session: mount.session,
			options: mount.options,
		};
		const stopDrop = attachTextDrop(codeEditor, container, () => latestRef.current.editing?.drop);
		const menuIcons = decorateEditorContextMenus(codeEditor);
		if (isEditorViewState(mount.viewState)) codeEditor.restoreViewState(mount.viewState);
		const threads = mount.review ? attachReviewThreads(codeEditor, setReviewZones) : null;
		const commenting = threads
			? attachReviewCommenting(codeEditor, threads, mount.commentLabels)
			: null;
		threadsRef.current = threads;
		commentingRef.current = commenting;
		const reading = () => codeEditor.getRawOptions().readOnly === true;
		const textFocus = codeEditor.onDidFocusEditorText(() => {
			if (reading()) container.setAttribute("data-text-entry", "false");
		});
		const textBlur = codeEditor.onDidBlurEditorText(() => {
			container.removeAttribute("data-text-entry");
		});
		const readingKeys = codeEditor.onKeyDown((event) => {
			const press = event.browserEvent;
			if (!reading() || !codeEditor.hasTextFocus() || NATIVE_READING_KEYS.has(press.key)) return;
			const keys = latestRef.current.readerKeys;
			const command = readingCommand(press, keys, keys.match(press, { textEntry: false }));
			if (!command) return;
			event.preventDefault();
			event.stopPropagation();
			readCode(codeEditor, command);
		});
		return () => {
			readingKeys.dispose();
			textFocus.dispose();
			textBlur.dispose();
			const saved = codeEditor.saveViewState();
			if (saved) latestRef.current.onViewState?.(saved);
			stopDrop();
			menuIcons.dispose();
			commenting?.dispose();
			threads?.dispose();
			threadsRef.current = null;
			commentingRef.current = null;
			editorRef.current = null;
			saveRef.current = null;
			decorationsRef.current = [];
			save.dispose();
			if (sessionRef.current) codeEditor.dispose();
			else disposeFileEditor(codeEditor);
			sessionRef.current = null;
		};
	}, []);

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		const applied = appliedRef.current;
		const attachedSession = session ?? applied.session;
		if (
			!codeEditor ||
			(applied.scope === scope &&
				applied.path === path &&
				applied.text === text &&
				applied.session === attachedSession)
		) {
			return;
		}
		if (session && session !== applied.session) {
			const held = acquireEditSession(session, path, text);
			const previous = codeEditor.getModel();
			codeEditor.setModel(held.model);
			if (!sessionRef.current) previous?.dispose();
			held.session.onDirtyChange((dirty) => hostRef.current?.onDirtyChange(dirty));
			held.session.syncSaved(text);
			sessionRef.current = held.session;
		} else if (sessionRef.current) {
			sessionRef.current.syncSaved(text);
		} else {
			syncFileModel(codeEditor, { scope, path, text }, applied.text);
		}
		appliedRef.current = { ...applied, scope, path, text, session: attachedSession };
	}, [scope, path, text, session]);

	useLayoutEffect(() => {
		saveRef.current?.setEditable(editable);
		// The read-only mark is set on focus and cleared on blur; an editor that changes mode while
		// focused (the tab's metadata lands, a reconnect) must not keep the other mode's mark.
		const container = containerRef.current;
		if (!container) return;
		if (editable) container.removeAttribute("data-text-entry");
		else if (editorRef.current?.hasTextFocus()) container.setAttribute("data-text-entry", "false");
	}, [editable]);

	useLayoutEffect(() => {
		commentingRef.current?.setLabels(commentLabels);
	}, [commentLabels]);

	useLayoutEffect(() => {
		commentingRef.current?.setBlocked(commentBlock);
	}, [commentBlock]);

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		if (!codeEditor || appliedRef.current.options === options) return;
		appliedRef.current = { ...appliedRef.current, options };
		codeEditor.updateOptions(options);
	}, [options]);

	useEffect(() => remeasureEditorFonts(font), [font]);

	const closeComposer = () => threadsRef.current?.closeComposer();
	const returnFocus = (line?: number) => {
		const codeEditor = editorRef.current;
		if (!codeEditor) return;
		if (line !== undefined) codeEditor.setPosition({ lineNumber: line, column: 1 });
		codeEditor.focus();
	};
	const layoutReviewZones = () => threadsRef.current?.layout();

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		const freshMount = freshMountRef.current;
		freshMountRef.current = false;
		if (!review || !codeEditor) return;
		threadsRef.current?.setThreads(review.threads);
		decorationsRef.current = applyReviewDecorations(
			codeEditor,
			decorationsRef.current,
			review.threads,
		);
		const line = focusLine(review);
		if (line === null) return;
		if (freshMount) revealLineNow(codeEditor, line);
		else codeEditor.revealLineInCenter(line);
		const focus = review.focus;
		if (focus?.moveFocus) focusCommentCardWhenRendered(() => containerRef.current, focus.id);
		review.onFocusHandled();
	}, [review]);

	const revealLine = reveal?.line;
	const revealColumn = reveal?.column;
	const revealLength = reveal?.length;
	const revealTick = reveal?.tick;
	const revealHandled = useEffectEvent((tick: number) => onRevealHandled?.(tick));
	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		if (!codeEditor || revealLine === undefined || revealTick === undefined) return;
		revealLineNow(codeEditor, revealLine);
		const column = revealColumn ?? 1;
		codeEditor.setSelection({
			startLineNumber: revealLine,
			startColumn: column,
			endLineNumber: revealLine,
			endColumn: column + (revealLength ?? 0),
		});
		revealHandled(revealTick);
	}, [revealLine, revealColumn, revealLength, revealTick]);

	return (
		<>
			<div
				ref={containerRef}
				data-focus-default
				data-key-scope={READER_SCOPE}
				className="h-full w-full text-left"
			/>
			<MonacoReviewZones
				zones={reviewZones}
				review={review}
				onCloseComposer={closeComposer}
				onReturnFocus={returnFocus}
				onRendered={layoutReviewZones}
			/>
		</>
	);
}
