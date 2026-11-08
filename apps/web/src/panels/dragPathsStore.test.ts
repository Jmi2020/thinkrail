import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { DROPPED_FILES_PROTOCOL_VERSION } from "@thinkrail/contracts";

const requests: { method: string; params: unknown }[] = [];
let answer: () => Promise<unknown> = async () => ({ paths: [] });
const actualTransport = await import("../transport");
mock.module("../transport", () => ({
	...actualTransport,
	getTransport: () => ({
		request: (method: string, params: unknown) => {
			requests.push({ method, params });
			return answer();
		},
	}),
}));

const { useAppStore } = await import("../store");
const { adoptDroppedPaths } = await import("./dragPathsStore");

const STAGING = "/Users/me/.thinkrail/drop-staging";
const SHOT = `${STAGING}/u/0/Screenshot 1.png`;

function installBridge(nativeFileDrops: unknown): void {
	Object.defineProperty(globalThis, "__THINKRAIL_NATIVE_DROP__", {
		value: {
			readDroppedPaths: async () => [],
			subscribeFileDrops: () => () => {},
			nativeFileDrops,
		},
		configurable: true,
	});
}

function toastTexts(): string[] {
	return useAppStore.getState().toasts.map((toast) => `${toast.variant}: ${toast.message}`);
}

beforeEach(() => {
	requests.length = 0;
	answer = async () => ({ paths: ["/w/.thinkrail-drops/Screenshot 1.png"] });
	useAppStore.setState(useAppStore.getInitialState(), true);
	useAppStore.setState({ protocolVersion: DROPPED_FILES_PROTOCOL_VERSION });
	installBridge({ stagingDirectory: STAGING });
});

afterEach(() => {
	Reflect.deleteProperty(globalThis, "__THINKRAIL_NATIVE_DROP__");
});

test("a staged drop is moved into the workspace before it is inserted", async () => {
	await expect(adoptDroppedPaths("ws", ["/Users/me/a.txt", SHOT])).resolves.toEqual([
		"/Users/me/a.txt",
		"/w/.thinkrail-drops/Screenshot 1.png",
	]);
	expect(requests).toEqual([
		{ method: "fs.adoptDroppedFiles", params: { workspaceId: "ws", paths: [SHOT] } },
	]);
	expect(toastTexts()).toEqual([]);
});

test("a Finder drop is inserted as it is, without asking the host", async () => {
	await expect(adoptDroppedPaths("ws", ["/Users/me/a.txt"])).resolves.toEqual(["/Users/me/a.txt"]);
	installBridge(undefined);
	await expect(adoptDroppedPaths("ws", [SHOT])).resolves.toEqual([SHOT]);
	expect(requests).toEqual([]);
});

test("a refused adoption, or a host without it, inserts nothing and says the paths are unavailable", async () => {
	answer = async () => {
		throw new Error("A dropped file is not a staged drop");
	};
	await expect(adoptDroppedPaths("ws", [SHOT])).resolves.toBeNull();
	expect(toastTexts()).toEqual(["error: Couldn't get the paths of the dropped files"]);
	useAppStore.getState().dismissToast(useAppStore.getState().toasts[0]?.id ?? "");
	useAppStore.setState({ protocolVersion: DROPPED_FILES_PROTOCOL_VERSION - 1 });
	await expect(adoptDroppedPaths("ws", [SHOT])).resolves.toBeNull();
	expect(requests).toHaveLength(1);
	expect(toastTexts()).toEqual(["error: Couldn't get the paths of the dropped files"]);
});
