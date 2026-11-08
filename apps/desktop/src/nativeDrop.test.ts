import { describe, expect, test } from "bun:test";
import { MAX_DROPPED_PATHS, type NativeFileDrop } from "@thinkrail/contracts";
import {
	createDropProbeLog,
	createFileDropForwarder,
	createNativeDropBridge,
	DROP_PROBE_GLOBAL,
	type DropProbeDocument,
	injectDropProbe,
	injectNativeFileDrops,
	installDropProbe,
	NATIVE_FILE_DROPS_GLOBAL,
	readDropProbeDrop,
	readFileDropDetail,
	readNativeFileDrops,
} from "./nativeDrop";

type Listener = (event: Event) => void;

function fakeWindow() {
	const listeners: { type: string; listener: Listener; capture: boolean }[] = [];
	return {
		listeners,
		addEventListener(
			type: string,
			listener: Listener,
			options?: boolean | AddEventListenerOptions,
		) {
			const capture = typeof options === "boolean" ? options : options?.capture === true;
			listeners.push({ type, listener, capture });
		},
		fire(type: string, event: Partial<DragEvent>) {
			for (const entry of listeners) if (entry.type === type) entry.listener(event as Event);
		},
	};
}

function transfer(data: Record<string, string>, names: string[] = []): DataTransfer {
	const files = names.map((name) => ({ name }));
	return {
		types: [...Object.keys(data), ...(names.length > 0 ? ["Files"] : [])],
		getData: (type: string) => data[type] ?? "",
		files,
	} as unknown as DataTransfer;
}

function setup() {
	const target = fakeWindow();
	let now = 1000;
	let reads = 0;
	const fileDropListeners: ((drop: NativeFileDrop) => void)[] = [];
	const bridge = createNativeDropBridge(
		target,
		async () => {
			reads += 1;
			return ["/tmp/a"];
		},
		(listener) => {
			fileDropListeners.push(listener);
			return () => fileDropListeners.splice(fileDropListeners.indexOf(listener), 1);
		},
		null,
		() => now,
	);
	return {
		target,
		bridge,
		fileDropListeners,
		reads: () => reads,
		advance: (ms: number) => {
			now += ms;
		},
		drop: (isTrusted: boolean, data: DataTransfer = transfer({}, ["a"])) =>
			target.fire("drop", { isTrusted, dataTransfer: data }),
	};
}

describe("createNativeDropBridge", () => {
	test("is frozen and observes drops in the capture phase", () => {
		const { bridge, target } = setup();
		expect(Object.isFrozen(bridge)).toBe(true);
		expect(target.listeners.map(({ type, capture }) => ({ type, capture }))).toEqual([
			{ type: "drop", capture: true },
		]);
	});

	test("reads once per trusted file drop, within the window", async () => {
		const { bridge, drop, reads, advance } = setup();
		drop(true);
		await expect(bridge.readDroppedPaths()).resolves.toEqual(["/tmp/a"]);
		await expect(bridge.readDroppedPaths()).resolves.toEqual([]);
		expect(reads()).toBe(1);

		drop(true);
		advance(2001);
		await expect(bridge.readDroppedPaths()).resolves.toEqual([]);
		expect(reads()).toBe(1);

		drop(true);
		advance(2000);
		await expect(bridge.readDroppedPaths()).resolves.toEqual(["/tmp/a"]);
		expect(reads()).toBe(2);
	});

	test("stays closed without a drop, for synthetic drops and for drops without files", async () => {
		const { bridge, drop, reads } = setup();
		await expect(bridge.readDroppedPaths()).resolves.toEqual([]);
		drop(false);
		await expect(bridge.readDroppedPaths()).resolves.toEqual([]);
		drop(true, transfer({ "text/uri-list": "https://example.com" }));
		await expect(bridge.readDroppedPaths()).resolves.toEqual([]);
		expect(reads()).toBe(0);
	});
});

describe("native macOS file drops", () => {
	test("a bridge whose shell resolves every drop never reads the drag pasteboard", async () => {
		const target = fakeWindow();
		let reads = 0;
		const bridge = createNativeDropBridge(
			target,
			async () => {
				reads += 1;
				return ["/tmp/a"];
			},
			() => () => {},
			{ stagingDirectory: "/Users/me/.thinkrail/drop-staging" },
		);
		target.fire("drop", { isTrusted: true, dataTransfer: transfer({}, ["a"]) });
		await expect(bridge.readDroppedPaths()).resolves.toEqual([]);
		expect(reads).toBe(0);
		expect(target.listeners).toEqual([]);
		expect(bridge.nativeFileDrops).toEqual({
			stagingDirectory: "/Users/me/.thinkrail/drop-staging",
		});
		expect(Object.isFrozen(bridge.nativeFileDrops)).toBe(true);
		expect(typeof bridge.subscribeFileDrops).toBe("function");
	});

	test("a bridge without native drops keeps the pasteboard read and has no staging folder", () => {
		const { bridge } = setup();
		expect(bridge.nativeFileDrops).toBeUndefined();
	});

	test("the staging folder reaches the preload as an absolute path or not at all", () => {
		const source = injectNativeFileDrops("void 0;", { stagingDirectory: "/s </script>" });
		expect(source).toContain(JSON.stringify(NATIVE_FILE_DROPS_GLOBAL));
		expect(source).not.toContain("</script>");
		expect(source.endsWith("void 0;")).toBe(true);
		expect(readNativeFileDrops({ stagingDirectory: "/s" })).toEqual({ stagingDirectory: "/s" });
		for (const value of [
			undefined,
			null,
			"/s",
			{},
			{ stagingDirectory: "s" },
			{ stagingDirectory: 1 },
		]) {
			expect(readNativeFileDrops(value)).toBeNull();
		}
	});
});

describe("installDropProbe", () => {
	test("accepts file and URI drags so the drop fires, and leaves others alone", () => {
		const target = fakeWindow();
		installDropProbe(target, () => {});
		const prevented: string[][] = [];
		for (const types of [["Files"], ["text/uri-list"], ["text/plain"], []]) {
			target.fire("dragover", {
				dataTransfer: { types } as unknown as DataTransfer,
				preventDefault: () => prevented.push(types),
			});
		}
		expect(prevented).toEqual([["Files"], ["text/uri-list"]]);
		expect(target.listeners.every((entry) => entry.capture)).toBe(true);
	});

	test("sends what a file or URI drop delivered and where it landed, never the dragged text", () => {
		const target = fakeWindow();
		const sent: unknown[] = [];
		installDropProbe(target, (drop) => sent.push(drop));
		const landing = {
			closest: (selector: string) =>
				selector === "[data-testid]" ? { getAttribute: () => "terminal-instance" } : null,
		};
		target.fire("drop", {
			dataTransfer: transfer({ "text/uri-list": "", "text/plain": "secret" }, ["a b.txt"]),
			target: landing as unknown as EventTarget,
		});
		target.fire("drop", { dataTransfer: transfer({ "text/plain": "dragged prose" }) });
		target.fire("drop", { dataTransfer: transfer({ "text/uri-list": "https://x.test/" }) });
		expect(sent).toEqual([
			{
				types: ["text/uri-list", "text/plain", "Files"],
				uriList: "",
				textLength: 6,
				names: ["a b.txt"],
				target: "terminal-instance",
			},
			{
				types: ["text/uri-list"],
				uriList: "https://x.test/",
				textLength: 0,
				names: [],
				target: null,
			},
		]);
	});
});

describe("drop probe log", () => {
	test("validates and bounds a probed drop", () => {
		const valid = { types: ["Files"], uriList: "", textLength: 0, names: [], target: null };
		expect(readDropProbeDrop(null)).toBeNull();
		expect(readDropProbeDrop(valid)).toEqual(valid);
		for (const bad of [
			{ types: "Files" },
			{ types: [1] },
			{ textLength: -1 },
			{ textLength: "3" },
			{ text: "x", textLength: undefined },
			{ target: 3 },
		]) {
			expect(readDropProbeDrop({ ...valid, ...bad })).toBeNull();
		}
		const bounded = readDropProbeDrop({
			...valid,
			uriList: "u".repeat(20_000),
			names: Array.from({ length: 300 }, () => "n".repeat(20_000)),
			target: "t".repeat(20_000),
			extra: "dropped",
		});
		expect(bounded?.uriList).toHaveLength(16 * 1024);
		expect(bounded?.names).toHaveLength(256);
		expect(bounded?.names[0]).toHaveLength(16 * 1024);
		expect(bounded?.target).toHaveLength(16 * 1024);
		expect(bounded && "extra" in bounded).toBe(false);
	});

	test("keeps the last 20 drops and reads and rewrites the document each time", () => {
		const written: DropProbeDocument[] = [];
		const log = createDropProbeLog(
			(document) => written.push(structuredClone(document)),
			() => "2026-11-06T00:00:00.000Z",
		);
		for (let index = 0; index < 25; index += 1) {
			log.recordDrop({
				types: ["Files"],
				uriList: "",
				textLength: 0,
				names: [`f${index}`],
				target: null,
			});
		}
		log.recordDrop("malformed");
		log.recordRead({ changeCount: 3, paths: ["/tmp/a"] });
		log.recordRead({ error: "DRAG_PASTEBOARD_TIMEOUT" });
		const last = written.at(-1);
		expect(written).toHaveLength(27);
		expect(last?.drops).toHaveLength(20);
		expect(last?.drops[0]?.names).toEqual(["f5"]);
		expect(last?.drops[0]?.at).toBe("2026-11-06T00:00:00.000Z");
		expect(last?.reads).toEqual([
			{ at: "2026-11-06T00:00:00.000Z", changeCount: 3, paths: ["/tmp/a"] },
			{ at: "2026-11-06T00:00:00.000Z", error: "DRAG_PASTEBOARD_TIMEOUT" },
		]);
	});

	test("injectDropProbe seeds the preload flag", () => {
		const source = injectDropProbe("void 0;");
		expect(source).toContain(JSON.stringify(DROP_PROBE_GLOBAL));
		expect(source.endsWith("void 0;")).toBe(true);
	});
});

function detail(paths: unknown, extra: Record<string, unknown> = {}) {
	return { paths, skipped: 0, truncated: false, x: 1, y: 2, ...extra };
}

function drop(paths: string[], extra: Partial<NativeFileDrop> = {}): NativeFileDrop {
	return { paths, skipped: 0, tooMany: false, x: 1, y: 2, ...extra };
}

describe("native file drops", () => {
	test("the bridge passes file-drop subscriptions through to the shell's push", () => {
		const { bridge, fileDropListeners } = setup();
		const seen: NativeFileDrop[] = [];
		const stop = bridge.subscribeFileDrops?.((pushed) => seen.push(pushed));
		expect(fileDropListeners).toHaveLength(1);
		fileDropListeners[0]?.(drop(["/tmp/a"]));
		expect(seen).toEqual([drop(["/tmp/a"])]);
		stop?.();
		expect(fileDropListeners).toHaveLength(0);
	});

	test("readFileDropDetail keeps up to MAX_DROPPED_PATHS absolute paths, the skipped count and a finite point", () => {
		expect(readFileDropDetail(detail(["/tmp/a b", "/tmp/naïve"], { x: 430, y: 700 }))).toEqual(
			drop(["/tmp/a b", "/tmp/naïve"], { x: 430, y: 700 }),
		);
		expect(readFileDropDetail(detail(Array(MAX_DROPPED_PATHS).fill("/tmp/a")))?.paths).toHaveLength(
			MAX_DROPPED_PATHS,
		);
		expect(readFileDropDetail(detail(["/tmp/a"], { skipped: 2 }))).toEqual(
			drop(["/tmp/a"], { skipped: 2 }),
		);
		expect(readFileDropDetail(detail([], { skipped: 1 }))).toEqual(drop([], { skipped: 1 }));
	});

	test("readFileDropDetail turns a truncated or oversized drop into tooMany with no paths", () => {
		expect(readFileDropDetail(detail(["/tmp/a"], { truncated: true, skipped: 3 }))).toEqual(
			drop([], { tooMany: true, skipped: 3 }),
		);
		expect(readFileDropDetail(detail(Array(MAX_DROPPED_PATHS + 1).fill("/tmp/a")))).toEqual(
			drop([], { tooMany: true }),
		);
	});

	test("readFileDropDetail leaves control characters for the web to refuse per path", () => {
		expect(readFileDropDetail(detail(["/tmp/line\nbreak"]))?.paths).toEqual(["/tmp/line\nbreak"]);
	});

	test("readFileDropDetail rejects anything else", () => {
		for (const value of [
			null,
			"/tmp/a",
			[],
			detail([]),
			detail(["tmp/a"]),
			detail(["/tmp/a", 7]),
			detail("/tmp/a"),
			detail(["/tmp/a"], { skipped: -1 }),
			detail(["/tmp/a"], { skipped: 1.5 }),
			detail(["/tmp/a"], { skipped: "1" }),
			detail(["/tmp/a"], { truncated: 1 }),
			detail(["/tmp/a"], { x: Number.NaN }),
			detail(["/tmp/a"], { y: Number.POSITIVE_INFINITY }),
			detail(["/tmp/a"], { x: "1" }),
			{ paths: ["/tmp/a"], skipped: 0, x: 0, y: 0 },
			{ paths: ["/tmp/a"], truncated: false, x: 0, y: 0 },
		]) {
			expect(readFileDropDetail(value)).toBeNull();
		}
	});

	test("the forwarder sends valid drops, at most one per 250 ms", () => {
		let now = 10_000;
		const sent: NativeFileDrop[] = [];
		const forward = createFileDropForwarder(
			(pushed) => sent.push(pushed),
			() => now,
		);
		forward(detail(["/tmp/a"]));
		now += 249;
		forward(detail(["/tmp/b"]));
		now += 1;
		forward(detail(["relative"]));
		forward(detail(["/tmp/c"], { x: 3, y: 4 }));
		expect(sent).toEqual([drop(["/tmp/a"]), drop(["/tmp/c"], { x: 3, y: 4 })]);
	});

	test("the forwarder copies the paths it sends", () => {
		const sent: NativeFileDrop[] = [];
		const paths = ["/tmp/a"];
		createFileDropForwarder((pushed) => sent.push(pushed))(detail(paths));
		paths.push("/tmp/b");
		expect(sent[0]?.paths).toEqual(["/tmp/a"]);
	});
});
