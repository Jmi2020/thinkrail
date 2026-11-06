import { beforeEach, expect, mock, test } from "bun:test";
import type { FileWriteResult } from "@thinkrail/contracts";
import type { EditingSession } from "@thinkrail/resource-renderers";

let settle: ((result: FileWriteResult) => void) | null = null;
const actualTransport = await import("../transport");
mock.module("../transport", () => ({
	...actualTransport,
	getTransport: () => ({
		request: () =>
			new Promise<FileWriteResult>((resolve) => {
				settle = resolve;
			}),
	}),
}));
const sessions = new Map<string, EditingSession>();
const actualRenderers = await import("@thinkrail/resource-renderers");
mock.module("@thinkrail/resource-renderers", () => ({
	...actualRenderers,
	editingSession: (key: string) => sessions.get(key),
}));

const { useAppStore } = await import("../store");
const { fileEditSessionKey } = await import("./fileEditSessions");
const { saveFileTab } = await import("./saveFileTab");

const KEY = fileEditSessionKey("ws", "a");
const SAVED: FileWriteResult = { ok: true, meta: { hash: "new", byteLength: 4, text: true } };

function fakeSession(synced: string[]): EditingSession {
	return {
		text: () => "new\n",
		syncSaved: (text) => {
			synced.push(text);
		},
		revert: () => {},
	};
}

beforeEach(() => {
	settle = null;
	sessions.clear();
	useAppStore.setState(useAppStore.getInitialState(), true);
	useAppStore.getState().openTab(
		{
			kind: "file",
			id: "a",
			workspaceId: "ws",
			name: "a.ts",
			path: "a.ts",
			content: "old\n",
			meta: { hash: "old", byteLength: 4, text: true },
		},
		"keep",
	);
	useAppStore.getState().setFileTabDirty("ws", "a", true);
});

function toastVariants(): string[] {
	return useAppStore.getState().toasts.map((toast) => toast.variant);
}

test("a save syncs the session it wrote from and says Saved", async () => {
	const synced: string[] = [];
	sessions.set(KEY, fakeSession(synced));
	const saving = saveFileTab("ws", "a");
	settle?.(SAVED);
	await saving;
	expect(synced).toEqual(["new\n"]);
	expect(toastVariants()).toEqual(["success"]);
});

test("a save whose tab closed while it was in flight skips the released session and still says Saved", async () => {
	const synced: string[] = [];
	sessions.set(KEY, fakeSession(synced));
	const saving = saveFileTab("ws", "a");
	sessions.delete(KEY);
	useAppStore.getState().closeTab("a", true, true, "ws");
	settle?.(SAVED);
	await saving;
	expect(synced).toEqual([]);
	expect(toastVariants()).toEqual(["success"]);
});
