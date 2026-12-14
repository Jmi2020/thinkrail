import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { resolve } from "node:path";
import type { ComponentProps } from "react";

if (process.env.THINKRAIL_FILE_PANE_DOM_CHILD !== "1") {
	test("an outside file's tab is never editable, while a workspace file's tab is", async () => {
		const child = Bun.spawn([process.execPath, "test", import.meta.path], {
			cwd: resolve(import.meta.dir, "../.."),
			env: { ...process.env, THINKRAIL_FILE_PANE_DOM_CHILD: "1" },
			stdout: "pipe",
			stderr: "pipe",
		});
		const [code, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		if (code !== 0)
			throw new Error(`Mounted file pane checks failed (${code}):\n${stdout}${stderr}`);
		expect(code).toBe(0);
	}, 15_000);
} else {
	const { PROTOCOL_VERSION } = await import("@thinkrail/contracts");
	const { isApplePlatform } = await import("@thinkrail/ui/keyboard");
	const { parseHTML } = await import("linkedom");
	const { act } = await import("react");
	const { createRoot } = await import("react-dom/client");

	const rendered: Record<string, unknown>[] = [];
	const saves: string[] = [];
	const reads: string[] = [];
	const renderers = await import("@thinkrail/resource-renderers");
	mock.module("@thinkrail/resource-renderers", () => ({
		...renderers,
		RendererView: (props: Record<string, unknown>) => {
			rendered.push(props);
			return null;
		},
		RendererToggles: () => null,
		UnplacedReviewStrip: () => null,
		useRendererSelection: () => ({
			mobile: false,
			candidates: [],
			renderer: { id: renderers.SOURCE_RENDERER_ID },
			implementationKey: renderers.SOURCE_RENDERER_ID,
			placedThreadIds: undefined,
			onPlacedThreadIds: () => {},
		}),
	}));
	mock.module("@thinkrail/ui/toolbar", () => ({
		Toolbar: ({ children, ...props }: ComponentProps<"div">) => <div {...props}>{children}</div>,
	}));
	mock.module("./saveFileTab", () => ({
		saveFileTab: async (workspaceId: string, id: string) => {
			saves.push(`${workspaceId}/${id}`);
		},
	}));
	const transport = await import("../transport");
	mock.module("../transport", () => ({
		...transport,
		getTransport: () => ({
			httpBase: () => "http://host.test",
			request: async (method: string) => {
				reads.push(method);
				return { content: "x\n", meta };
			},
		}),
	}));
	const { useAppStore } = await import("../store");
	const { FilePane } = await import("./FilePane");
	const { fileEditSessionKey } = await import("./fileEditSessions");

	type ReactGlobals = { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined; window?: unknown };
	const globals = globalThis as ReactGlobals;
	const saved = { act: globals.IS_REACT_ACT_ENVIRONMENT, window: globals.window };
	const dom = parseHTML("<!doctype html><html><body></body></html>");
	beforeAll(() => {
		globals.IS_REACT_ACT_ENVIRONMENT = true;
		globals.window = dom.window;
	});
	afterAll(() => {
		globals.IS_REACT_ACT_ENVIRONMENT = saved.act;
		globals.window = saved.window;
	});

	const meta = { hash: "base", byteLength: 2, text: true, mime: "text/plain" };
	const forgedConflict = { conflict: { diskHash: "disk" } };
	const base = {
		kind: "file",
		workspaceId: "w1",
		name: "a.txt",
		content: "x\n",
		meta,
		loadedTick: 0,
	} as const;

	async function mount(tab: Parameters<typeof FilePane>[0]["tab"]) {
		rendered.length = 0;
		saves.length = 0;
		const container = dom.document.createElement("div");
		dom.document.body.appendChild(container);
		const root = createRoot(container);
		await act(async () => root.render(<FilePane tab={tab} />));
		const pressModS = () => {
			const pane = container.querySelector("[data-file-pane]");
			if (!pane) throw new Error("no file pane");
			const event = new dom.window.Event("keydown", { bubbles: true, cancelable: true });
			const apple = isApplePlatform();
			Object.defineProperties(event, {
				code: { value: "KeyS" },
				metaKey: { value: apple },
				ctrlKey: { value: !apple },
				altKey: { value: false },
				shiftKey: { value: false },
			});
			pane.dispatchEvent(event);
		};
		return {
			editing: () => rendered.at(-1)?.editing as { session: string } | undefined,
			has: (testId: string) => container.querySelector(`[data-testid="${testId}"]`) !== null,
			pressModS,
			unmount: () => act(async () => root.unmount()),
		};
	}

	test("a file inside the workspace gets the editing session, Save, Mod+S and its conflict banner", async () => {
		useAppStore.setState({ protocolVersion: PROTOCOL_VERSION });
		const pane = await mount({ ...base, id: "in", path: "src/a.txt", edit: forgedConflict });
		expect(pane.editing()?.session).toBe(fileEditSessionKey("w1", "in"));
		expect(pane.has("file-save")).toBe(true);
		expect(pane.has("file-conflict-banner")).toBe(true);
		expect(pane.has("external-file-note")).toBe(false);
		pane.pressModS();
		expect(saves).toEqual(["w1/in"]);
		await pane.unmount();
	});

	test("a file outside every workspace never becomes editable, even with a forged dirty marker", async () => {
		useAppStore.setState({ protocolVersion: PROTOCOL_VERSION });
		reads.length = 0;
		const pane = await mount({
			...base,
			id: "out",
			path: "/elsewhere/a.txt",
			external: true,
			edit: forgedConflict,
		});
		expect(rendered.length).toBeGreaterThan(0);
		expect(rendered.every((props) => props.editing === undefined)).toBe(true);
		expect(pane.has("file-save")).toBe(false);
		expect(pane.has("file-conflict-banner")).toBe(false);
		expect(pane.has("external-file-note")).toBe(true);
		pane.pressModS();
		expect(saves).toEqual([]);
		expect(reads).toEqual(["fs.readExternalFile"]);
		await pane.unmount();
	});
}
