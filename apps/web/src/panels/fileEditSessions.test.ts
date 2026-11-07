import { beforeEach, expect, test } from "bun:test";
import { type FileTab, useAppStore } from "../store";
import { initUnsavedChangesGuard, keepsUnsavedTab } from "./fileEditSessions";

const FILE: FileTab = {
	kind: "file",
	id: "a",
	workspaceId: "ws",
	name: "a.ts",
	path: "a.ts",
	content: "base\n",
	meta: { hash: "base", byteLength: 5, text: true },
	loadedTick: 1,
};

beforeEach(() => {
	useAppStore.setState(useAppStore.getInitialState(), true);
	useAppStore.getState().openTab(FILE, "keep");
});

function fakeWindow() {
	const listeners = new Set<EventListenerOrEventListenerObject>();
	return {
		listeners,
		addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
			if (type === "beforeunload") listeners.add(listener);
		},
		removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
			if (type === "beforeunload") listeners.delete(listener);
		},
	};
}

test("beforeunload is guarded exactly while some file tab is dirty", () => {
	const target = fakeWindow();
	const stop = initUnsavedChangesGuard(target);
	expect(target.listeners.size).toBe(0);

	useAppStore.getState().setFileTabDirty("ws", "a", true);
	expect(target.listeners.size).toBe(1);
	const [listener] = target.listeners;
	const event = new Event("beforeunload", { cancelable: true });
	if (typeof listener === "function") listener(event);
	expect(event.defaultPrevented).toBe(true);

	useAppStore.getState().setFileTabDirty("ws", "a", false);
	expect(target.listeners.size).toBe(0);

	useAppStore.getState().setFileTabDirty("ws", "a", true);
	useAppStore.getState().closeTab("a", true, true, "ws");
	expect(target.listeners.size).toBe(0);

	useAppStore.getState().openTab(FILE, "keep");
	useAppStore.getState().setFileTabDirty("ws", "a", true);
	stop();
	expect(target.listeners.size).toBe(0);
	useAppStore.getState().setFileTabDirty("ws", "a", false);
	useAppStore.getState().setFileTabDirty("ws", "a", true);
	expect(target.listeners.size).toBe(0);
});

test("only a dirty file tab that this client is not closing survives a remote layout close", () => {
	const dirty: FileTab = { ...FILE, edit: {} };
	expect(keepsUnsavedTab(dirty, "file:a.ts", new Set())).toBe(true);
	expect(keepsUnsavedTab(dirty, "file:a.ts", new Set(["file:a.ts"]))).toBe(false);
	expect(keepsUnsavedTab(FILE, "file:a.ts", new Set())).toBe(false);
});
