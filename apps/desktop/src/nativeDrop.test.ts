import { describe, expect, test } from "bun:test";
import {
	createDropProbeLog,
	createNativeDropBridge,
	DROP_PROBE_GLOBAL,
	type DropProbeDocument,
	injectDropProbe,
	installDropProbe,
	readDropProbeDrop,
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
	const bridge = createNativeDropBridge(
		target,
		async () => {
			reads += 1;
			return ["/tmp/a"];
		},
		() => now,
	);
	return {
		target,
		bridge,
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

	test("sends what the drop delivered", () => {
		const target = fakeWindow();
		const sent: unknown[] = [];
		installDropProbe(target, (drop) => sent.push(drop));
		target.fire("drop", {
			dataTransfer: transfer({ "text/uri-list": "", "text/plain": "x" }, ["a b.txt"]),
		});
		expect(sent).toEqual([
			{
				types: ["text/uri-list", "text/plain", "Files"],
				uriList: "",
				text: "x",
				names: ["a b.txt"],
			},
		]);
	});
});

describe("drop probe log", () => {
	test("validates and bounds a probed drop", () => {
		expect(readDropProbeDrop(null)).toBeNull();
		expect(readDropProbeDrop({ types: "Files", uriList: "", text: "", names: [] })).toBeNull();
		expect(readDropProbeDrop({ types: [1], uriList: "", text: "", names: [] })).toBeNull();
		const bounded = readDropProbeDrop({
			types: ["Files"],
			uriList: "u".repeat(20_000),
			text: "",
			names: Array.from({ length: 300 }, () => "n".repeat(20_000)),
			extra: "dropped",
		});
		expect(bounded?.uriList).toHaveLength(16 * 1024);
		expect(bounded?.names).toHaveLength(256);
		expect(bounded?.names[0]).toHaveLength(16 * 1024);
		expect(bounded && "extra" in bounded).toBe(false);
	});

	test("keeps the last 20 drops and reads and rewrites the document each time", () => {
		const written: DropProbeDocument[] = [];
		const log = createDropProbeLog(
			(document) => written.push(structuredClone(document)),
			() => "2026-11-06T00:00:00.000Z",
		);
		for (let index = 0; index < 25; index += 1) {
			log.recordDrop({ types: ["Files"], uriList: "", text: "", names: [`f${index}`] });
		}
		log.recordDrop("malformed");
		log.recordRead({ paths: ["/tmp/a"] });
		log.recordRead({ error: "DRAG_PASTEBOARD_TIMEOUT" });
		const last = written.at(-1);
		expect(written).toHaveLength(27);
		expect(last?.drops).toHaveLength(20);
		expect(last?.drops[0]?.names).toEqual(["f5"]);
		expect(last?.drops[0]?.at).toBe("2026-11-06T00:00:00.000Z");
		expect(last?.reads).toEqual([
			{ at: "2026-11-06T00:00:00.000Z", paths: ["/tmp/a"] },
			{ at: "2026-11-06T00:00:00.000Z", error: "DRAG_PASTEBOARD_TIMEOUT" },
		]);
	});

	test("injectDropProbe seeds the preload flag", () => {
		const source = injectDropProbe("void 0;");
		expect(source).toContain(JSON.stringify(DROP_PROBE_GLOBAL));
		expect(source.endsWith("void 0;")).toBe(true);
	});
});
