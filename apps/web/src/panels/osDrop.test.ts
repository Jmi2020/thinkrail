import { describe, expect, it } from "bun:test";
import {
	MAX_DROPPED_PATHS,
	type NativeDropBridge,
	type NativeFileDrop,
} from "@thinkrail/contracts";
import { PathsDropEvent } from "@thinkrail/resource-renderers";
import {
	adoptStagedDropPaths,
	dispatchNativeFileDrop,
	fileUriPaths,
	hasOsFileDrag,
	isStagedDropPath,
	matchesDroppedNames,
	nativeDropPaths,
	nativeDropStaging,
	nativeFileDropNotice,
	type OsDrop,
	readNativeDropBridge,
	readNativeFileDrop,
	readOsDrop,
	resolveOsDropPaths,
	subscribeNativeFileDrops,
} from "./osDrop";

function fakeTransfer(data: Record<string, string>, names: string[]): DataTransfer {
	const files = names.map((name) => ({ name }));
	return {
		types: [...Object.keys(data), ...(names.length > 0 ? ["Files"] : [])],
		getData: (type: string) => data[type] ?? "",
		files: Object.assign(files, { item: (index: number) => files[index] ?? null }),
	} as unknown as DataTransfer;
}

function bridge(answer: () => Promise<unknown>): NativeDropBridge & { calls: number } {
	const value = {
		calls: 0,
		readDroppedPaths: () => {
			value.calls += 1;
			return answer() as Promise<string[]>;
		},
	};
	return value;
}

describe("hasOsFileDrag", () => {
	it("accepts only drags that carry files", () => {
		expect(hasOsFileDrag(["Files"])).toBe(true);
		expect(hasOsFileDrag(["text/uri-list", "Files"])).toBe(true);
		expect(hasOsFileDrag(["text/uri-list"])).toBe(false);
		expect(hasOsFileDrag(["text/plain"])).toBe(false);
		expect(hasOsFileDrag([])).toBe(false);
	});
});

describe("fileUriPaths", () => {
	it("percent-decodes file URIs, including non-ASCII and reserved characters", () => {
		expect(
			fileUriPaths("file:///Users/me/a%20b.txt\nfile:///tmp/na%C3%AFve%27s%23.md", "darwin"),
		).toEqual(["/Users/me/a b.txt", "/tmp/naïve's#.md"]);
	});

	it("accepts an empty or localhost host and the single-slash form", () => {
		expect(fileUriPaths("file://localhost/srv/x\r\nfile:/srv/y\r\nfile:///srv/z", "linux")).toEqual(
			["/srv/x", "/srv/y", "/srv/z"],
		);
		expect(fileUriPaths("file://LOCALHOST/srv/x", "linux")).toEqual(["/srv/x"]);
	});

	it("ignores other schemes, remote hosts, queries, fragments, comments and junk", () => {
		expect(
			fileUriPaths(
				[
					"# a comment",
					"",
					"https://example.com/a",
					"file://server/share/a",
					"file:///tmp/q?x=1",
					"file:///tmp/h#frag",
					"not a uri",
					"file:///tmp/bad%E0%A4%A",
					"  file:///tmp/kept  ",
				].join("\r\n"),
				"linux",
			),
		).toEqual(["/tmp/kept"]);
	});

	it("keeps decoded control characters for isSafeDropPath to refuse and count", () => {
		expect(fileUriPaths("file:///tmp/a%0Ab", "linux")).toEqual(["/tmp/a\nb"]);
	});

	it("turns drive-letter URIs into Windows paths on a Windows host", () => {
		expect(fileUriPaths("file:///C:/Users/me/a%20b.txt\nfile:///tmp/x", "win32")).toEqual([
			"C:\\Users\\me\\a b.txt",
		]);
		expect(fileUriPaths("file:///C:/x", "darwin")).toEqual(["/C:/x"]);
	});

	it("resolves nothing for an empty list or more than 256 paths", () => {
		expect(fileUriPaths("", "linux")).toEqual([]);
		const many = Array.from({ length: 257 }, (_, index) => `file:///tmp/${index}`).join("\n");
		expect(fileUriPaths(many, "linux")).toEqual([]);
		expect(fileUriPaths(many.split("\n").slice(0, 256).join("\n"), "linux")).toHaveLength(256);
	});
});

describe("matchesDroppedNames", () => {
	it("compares basenames as a multiset, in any order", () => {
		expect(matchesDroppedNames(["/a/x.ts", "/b/y.ts", "/c/x.ts"], ["x.ts", "x.ts", "y.ts"])).toBe(
			true,
		);
		expect(matchesDroppedNames(["/a/x.ts", "/b/y.ts"], ["x.ts", "x.ts"])).toBe(false);
		expect(matchesDroppedNames(["/a/x.ts"], ["x.ts", "y.ts"])).toBe(false);
		expect(matchesDroppedNames(["/a/x.ts", "/a/y.ts"], ["y.ts"])).toBe(false);
	});

	it("matches a folder path and ignores Unicode normalization differences", () => {
		expect(matchesDroppedNames(["/Users/me/My Folder/"], ["My Folder"])).toBe(true);
		expect(matchesDroppedNames(["/tmp/nai\u0308ve.txt"], ["na\u00efve.txt"])).toBe(true);
	});

	it("never matches an empty drop", () => {
		expect(matchesDroppedNames([], [])).toBe(false);
	});
});

describe("nativeDropPaths", () => {
	it("keeps an array of absolute paths", () => {
		expect(nativeDropPaths(["/a b/c", "/d"], "darwin")).toEqual(["/a b/c", "/d"]);
		expect(nativeDropPaths(["C:\\a", "\\\\srv\\share\\b"], "win32")).toEqual([
			"C:\\a",
			"\\\\srv\\share\\b",
		]);
	});

	it("rejects the whole answer when any entry is malformed or there are too many", () => {
		for (const bad of [
			null,
			"/a",
			{ length: 1, 0: "/a" },
			["/a", 1],
			["/a", "relative"],
			["/a", ""],
			["C:\\a"],
			Array.from({ length: 257 }, (_, index) => `/tmp/${index}`),
		]) {
			expect(nativeDropPaths(bad, "darwin")).toEqual([]);
		}
		expect(nativeDropPaths(["/a"], "win32")).toEqual([]);
	});
});

describe("readNativeDropBridge", () => {
	it("returns the bridge only when it can read dropped paths", () => {
		const real = { readDroppedPaths: async () => [] };
		expect(readNativeDropBridge(real)).toBe(real);
		for (const value of [undefined, null, [], {}, { readDroppedPaths: true }]) {
			expect(readNativeDropBridge(value)).toBeNull();
		}
	});
});

describe("readOsDrop", () => {
	it("snapshots the URI list and file names while the event is live", () => {
		expect(readOsDrop(fakeTransfer({ "text/uri-list": "file:///a" }, ["a", "b"]))).toEqual<OsDrop>({
			uriList: "file:///a",
			names: ["a", "b"],
		});
		expect(readOsDrop(fakeTransfer({}, ["a"]))).toEqual<OsDrop>({ uriList: "", names: ["a"] });
	});
});

describe("resolveOsDropPaths", () => {
	it("prefers file URIs and never asks the shell for them", async () => {
		const shell = bridge(async () => ["/elsewhere/a"]);
		await expect(
			resolveOsDropPaths({ uriList: "file:///tmp/a", names: ["a"] }, "linux", shell),
		).resolves.toEqual(["/tmp/a"]);
		expect(shell.calls).toBe(0);
	});

	it("takes the shell's paths only when their basenames match the dropped files", async () => {
		const drop: OsDrop = { uriList: "", names: ["b.txt", "a b.txt"] };
		await expect(
			resolveOsDropPaths(
				drop,
				"darwin",
				bridge(async () => ["/x/a b.txt", "/y/b.txt"]),
			),
		).resolves.toEqual(["/x/a b.txt", "/y/b.txt"]);
		await expect(
			resolveOsDropPaths(
				drop,
				"darwin",
				bridge(async () => ["/x/stale.txt", "/y/b.txt"]),
			),
		).resolves.toEqual([]);
		await expect(
			resolveOsDropPaths(
				drop,
				"darwin",
				bridge(async () => ["/x/a b.txt", "relative/b.txt"]),
			),
		).resolves.toEqual([]);
	});

	it("resolves nothing when the shell is absent, fails, or the drop named no files", async () => {
		const drop: OsDrop = { uriList: "", names: ["a"] };
		await expect(resolveOsDropPaths(drop, "darwin", null)).resolves.toEqual([]);
		await expect(
			resolveOsDropPaths(
				drop,
				"darwin",
				bridge(async () => {
					throw new Error("rpc timeout");
				}),
			),
		).resolves.toEqual([]);
		const shell = bridge(async () => ["/a"]);
		await expect(resolveOsDropPaths({ uriList: "", names: [] }, "darwin", shell)).resolves.toEqual(
			[],
		);
		expect(shell.calls).toBe(0);
	});

	it("answers null for a web-content drop (only non-file URIs) without asking the shell", async () => {
		const shell = bridge(async () => ["/tmp/image.png"]);
		for (const uriList of ["https://example.com/image.png", "# c\r\nblob:https://x/1\r\ndata:,x"]) {
			await expect(
				resolveOsDropPaths({ uriList, names: ["image.png"] }, "darwin", shell),
			).resolves.toBeNull();
		}
		expect(shell.calls).toBe(0);
		await expect(
			resolveOsDropPaths(
				{ uriList: "file://server/share/image.png", names: ["image.png"] },
				"darwin",
				shell,
			),
		).resolves.toEqual(["/tmp/image.png"]);
	});

	it("asks the shell synchronously, while the preload's drop gate is still armed", () => {
		const shell = bridge(async () => ["/a"]);
		void resolveOsDropPaths({ uriList: "", names: ["a"] }, "darwin", shell);
		expect(shell.calls).toBe(1);
	});

	it("leaves a macOS drop to the native push when the shell resolves every drop, so it lands once", async () => {
		const shell = pushBridge();
		const native = { ...shell.value, nativeFileDrops: { stagingDirectory: STAGING } };
		for (const drop of [
			{ uriList: "", names: ["a"] },
			{ uriList: "file:///tmp/a", names: ["a"] },
		]) {
			await expect(resolveOsDropPaths(drop, "darwin", native)).resolves.toBeNull();
		}
		expect(shell.value.calls).toBe(0);
		await expect(
			resolveOsDropPaths({ uriList: "", names: ["a"] }, "darwin", shell.value),
		).resolves.toEqual(["/a"]);
		expect(shell.value.calls).toBe(1);
	});
});

const STAGING = "/Users/me/.thinkrail/drop-staging";

describe("staged native drops", () => {
	it("reads the staging folder only from a bridge that resolves drops natively", () => {
		const shell = pushBridge().value;
		expect(
			nativeDropStaging({ ...shell, nativeFileDrops: { stagingDirectory: `${STAGING}/` } }),
		).toBe(STAGING);
		expect(nativeDropStaging(shell)).toBeNull();
		expect(nativeDropStaging(null)).toBeNull();
		for (const nativeFileDrops of [
			{ stagingDirectory: "relative" },
			{ stagingDirectory: "/" },
			{},
		]) {
			expect(nativeDropStaging({ ...shell, nativeFileDrops } as NativeDropBridge)).toBeNull();
		}
	});

	it("knows a staged path by its folder", () => {
		expect(isStagedDropPath(`${STAGING}/u/0/Shot\u202F1.png`, STAGING)).toBe(true);
		expect(isStagedDropPath(`${STAGING}-other/a.png`, STAGING)).toBe(false);
		expect(isStagedDropPath(STAGING, STAGING)).toBe(false);
		expect(isStagedDropPath(`${STAGING}/../a.png`, STAGING)).toBe(false);
		expect(isStagedDropPath("/Users/me/Desktop/a.png", STAGING)).toBe(false);
	});

	it("adopts only the staged paths and keeps the drop's order", async () => {
		const asked: string[][] = [];
		const adopted = await adoptStagedDropPaths(
			["/Users/me/Desktop/a.png", `${STAGING}/u/0/shot.png`, "/b", `${STAGING}/u/1/two.png`],
			STAGING,
			async (staged) => {
				asked.push(staged);
				return { paths: ["/w/.thinkrail-drops/shot.png", "/w/.thinkrail-drops/two.png"] };
			},
		);
		expect(asked).toEqual([[`${STAGING}/u/0/shot.png`, `${STAGING}/u/1/two.png`]]);
		expect(adopted).toEqual([
			"/Users/me/Desktop/a.png",
			"/w/.thinkrail-drops/shot.png",
			"/b",
			"/w/.thinkrail-drops/two.png",
		]);
	});

	it("never asks the host about a drop with nothing staged", async () => {
		let asked = 0;
		const adopt = async () => {
			asked += 1;
			return { paths: [] };
		};
		await expect(adoptStagedDropPaths(["/a", "/b"], STAGING, adopt)).resolves.toEqual(["/a", "/b"]);
		await expect(adoptStagedDropPaths([`${STAGING}/u/0/a`], null, adopt)).resolves.toEqual([
			`${STAGING}/u/0/a`,
		]);
		expect(asked).toBe(0);
	});

	it("fails the whole drop when the host refuses or answers something else", async () => {
		const staged = [`${STAGING}/u/0/a.png`];
		for (const adopt of [
			async () => {
				throw new Error("DROP_SOURCE_REFUSED");
			},
			async () => ({ paths: [] }),
			async () => ({ paths: ["relative.png"] }),
			async () => ({ paths: [1] }),
			async () => null,
		]) {
			await expect(adoptStagedDropPaths(["/a", ...staged], STAGING, adopt)).resolves.toBeNull();
		}
	});
});

function dropTarget(handle: boolean) {
	const target = new EventTarget();
	const events: PathsDropEvent[] = [];
	target.addEventListener(PathsDropEvent.type, (event) => {
		if (!(event instanceof PathsDropEvent)) return;
		events.push(event);
		if (handle) event.preventDefault();
	});
	return { element: target as unknown as Element, events };
}

function push(paths: unknown, extra: Record<string, unknown> = {}) {
	return { paths, skipped: 0, tooMany: false, x: 10, y: 20.5, ...extra };
}

function pushed(paths: string[], extra: Partial<NativeFileDrop> = {}): NativeFileDrop {
	return { paths, skipped: 0, tooMany: false, x: 10, y: 20.5, ...extra };
}

describe("readNativeFileDrop", () => {
	it("keeps up to MAX_DROPPED_PATHS paths absolute on the host, the skip count and a finite point", () => {
		expect(readNativeFileDrop(push(["/a b", "/c"]), "linux")).toEqual(pushed(["/a b", "/c"]));
		expect(readNativeFileDrop(push(["C:\\a"]), "win32")?.paths).toEqual(["C:\\a"]);
		expect(
			readNativeFileDrop(push(Array(MAX_DROPPED_PATHS).fill("/a")), "linux")?.paths,
		).toHaveLength(MAX_DROPPED_PATHS);
	});

	it("keeps a drop that only reports skipped files or too many files", () => {
		expect(readNativeFileDrop(push([], { skipped: 2 }), "linux")).toEqual(
			pushed([], { skipped: 2 }),
		);
		expect(readNativeFileDrop(push([], { tooMany: true }), "linux")).toEqual(
			pushed([], { tooMany: true }),
		);
	});

	it("ignores any other push", () => {
		for (const value of [
			null,
			"/a",
			[],
			push([]),
			push(["a"]),
			push(["/a", 1]),
			push("/a"),
			push(Array(MAX_DROPPED_PATHS + 1).fill("/a")),
			push(["/a"], { skipped: -1 }),
			push(["/a"], { skipped: 0.5 }),
			push(["/a"], { tooMany: "no" }),
			push(["/a"], { x: Number.NaN }),
			push(["/a"], { y: Number.NEGATIVE_INFINITY }),
			push(["/a"], { x: "1" }),
			{ paths: ["/a"], x: 0, y: 0 },
		]) {
			expect(readNativeFileDrop(value, "linux")).toBeNull();
		}
		expect(readNativeFileDrop(push(["/a"]), "win32")).toBeNull();
	});
});

describe("dispatchNativeFileDrop", () => {
	const drop: NativeFileDrop = { paths: ["/a", "/b c"], skipped: 0, tooMany: false, x: 30, y: 40 };

	it("dispatches a bubbling, cancelable PathsDropEvent at the element under the point", () => {
		const { element, events } = dropTarget(true);
		const points: [number, number][] = [];
		const handled = dispatchNativeFileDrop(drop, (x, y) => {
			points.push([x, y]);
			return element;
		});
		expect(handled).toBe(true);
		expect(points).toEqual([[30, 40]]);
		expect(events).toHaveLength(1);
		const event = events[0];
		expect(event?.paths).toEqual(["/a", "/b c"]);
		expect([event?.clientX, event?.clientY]).toEqual([30, 40]);
		expect([event?.bubbles, event?.cancelable]).toEqual([true, true]);
	});

	it("reports a drop no view claimed, and ignores a point over nothing", () => {
		const { element, events } = dropTarget(false);
		expect(dispatchNativeFileDrop(drop, () => element)).toBe(false);
		expect(events).toHaveLength(1);
		expect(dispatchNativeFileDrop(drop, () => null)).toBe(false);
	});
});

function pushBridge() {
	const listeners = new Set<(drop: NativeFileDrop) => void>();
	const value: NativeDropBridge & { calls: number } = {
		calls: 0,
		readDroppedPaths: async () => {
			value.calls += 1;
			return ["/a"];
		},
		subscribeFileDrops: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
	return {
		value,
		push: (drop: unknown) => {
			for (const listener of listeners) listener(drop as NativeFileDrop);
		},
		listeners,
	};
}

describe("subscribeNativeFileDrops", () => {
	it("validates each push with the current host platform, dispatches it and reports claimed drops", () => {
		const shell = pushBridge();
		const { element, events } = dropTarget(true);
		const claimed: NativeFileDrop[] = [];
		let platform: "linux" | "win32" = "linux";
		const stop = subscribeNativeFileDrops(
			shell.value,
			() => platform,
			() => element,
			(drop) => claimed.push(drop),
		);
		shell.push(push(["/a"], { skipped: 1 }));
		shell.push(push(["relative"]));
		shell.push(push([], { tooMany: true }));
		platform = "win32";
		shell.push(push(["/a"]));
		expect(events.map((event) => event.paths)).toEqual([["/a"], []]);
		expect(claimed).toEqual([pushed(["/a"], { skipped: 1 }), pushed([], { tooMany: true })]);
		stop();
		expect(shell.listeners.size).toBe(0);
	});

	it("reports nothing for a drop no view claimed", () => {
		const shell = pushBridge();
		const claimed: NativeFileDrop[] = [];
		subscribeNativeFileDrops(
			shell.value,
			() => "linux",
			() => dropTarget(false).element,
			(drop) => claimed.push(drop),
		);
		shell.push(push([], { tooMany: true }));
		expect(claimed).toEqual([]);
	});

	it("does nothing without a shell that pushes drops", () => {
		const ignore = () => {};
		expect(() =>
			subscribeNativeFileDrops(
				null,
				() => "linux",
				() => null,
				ignore,
			)(),
		).not.toThrow();
		const readOnly: NativeDropBridge = { readDroppedPaths: async () => [] };
		expect(() =>
			subscribeNativeFileDrops(
				readOnly,
				() => "linux",
				() => null,
				ignore,
			)(),
		).not.toThrow();
	});
});

describe("nativeFileDropNotice", () => {
	it("refuses an oversized drop without also counting its skipped files", () => {
		expect(nativeFileDropNotice(pushed([], { tooMany: true, skipped: 3 }))).toEqual({
			kind: "unavailable",
		});
	});

	it("counts skipped files otherwise, and stays quiet for a clean drop", () => {
		expect(nativeFileDropNotice(pushed(["/a"], { skipped: 2 }))).toEqual({
			kind: "unresolved",
			count: 2,
		});
		expect(nativeFileDropNotice(pushed(["/a"]))).toBeNull();
	});
});

describe("resolveOsDropPaths with a shell that pushes native drops", () => {
	const drop: OsDrop = { uriList: "", names: ["a"] };

	it("leaves a Linux DOM file drop to the native push, without asking the shell or toasting", async () => {
		const shell = pushBridge();
		await expect(resolveOsDropPaths(drop, "linux", shell.value)).resolves.toBeNull();
		await expect(
			resolveOsDropPaths({ uriList: "file:///tmp/a", names: ["a"] }, "linux", shell.value),
		).resolves.toBeNull();
		expect(shell.value.calls).toBe(0);
	});

	it("still asks the shell on other hosts", async () => {
		const shell = pushBridge();
		await expect(resolveOsDropPaths(drop, "darwin", shell.value)).resolves.toEqual(["/a"]);
		expect(shell.value.calls).toBe(1);
	});
});
