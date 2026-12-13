import { afterAll, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionHostServices } from "@thinkrail/extension-api/server";
import { type ListResult, PM_API_VERSION, type ResolveResult } from "../api.ts";
import pm from "./index.ts";
import { pmQueriesWith } from "./queries.ts";

const root = mkdtempSync(join(tmpdir(), "pm-ext-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const GOLDEN = readFileSync(join(import.meta.dir, "fixtures/todos.v1.json"), "utf8");
const PM_PROJECT = "11111111-2222-4333-8444-555555555555";
const GARDEN = "66666666-7777-4888-8999-aaaaaaaaaaaa";

const refuse = () => {
	throw new Error("must not be called");
};

function host(dataDir: string, signal = new AbortController().signal): ExtensionHostServices {
	return {
		dataDir,
		log: { info: () => {}, warn: () => {} },
		signal,
		sessionsRoot: refuse,
		sessionScope: refuse,
		childTranscriptDirs: refuse,
		sessionStatus: refuse,
		messageAnchor: refuse,
		contextWindow: refuse,
		turnReceipts: refuse,
		turnTree: refuse,
		ensureArtifactsDir: refuse,
	} as unknown as ExtensionHostServices;
}

type Table = Readonly<Record<string, (params: unknown) => unknown>>;
/** Call a query by name (it must exist). */
function call(table: Table, name: string, params: unknown) {
	const fn = table[name];
	if (!fn) throw new Error(`no query ${name}`);
	return Promise.resolve().then(() => fn(params)); // a synchronous throw becomes a rejection
}

let n = 0;
function setup(withFile = true, mutate?: (v: Record<string, unknown>) => void) {
	const dir = join(root, `case-${n++}`);
	const stateDir = join(dir, "state");
	mkdirSync(stateDir, { recursive: true });
	if (withFile) {
		const v = JSON.parse(GOLDEN);
		v.hub.heartbeat_at = new Date().toISOString();
		mutate?.(v);
		writeFileSync(join(stateDir, "todos.json"), JSON.stringify(v));
	}
	const dataDir = join(dir, "thinkrail", "extensions", "pm");
	return { stateDir, dataDir, q: pmQueriesWith(host(dataDir), { stateDir }) };
}

describe("descriptor", () => {
	test("name, apiVersion, no tools", () => {
		expect(pm.name).toBe("pm");
		expect(pm.apiVersion).toBe(PM_API_VERSION);
		expect(pm.extensions).toEqual([]);
	});

	test("building the query table does no I/O", () => {
		const dataDir = join(root, "inert", "never-created");
		expect(() => pm.queries?.(host(dataDir))).not.toThrow();
		expect(existsSync(dataDir)).toBe(false);
	});
});

describe("todos.list", () => {
	test("scoped view with a stamp and daemon liveness", async () => {
		const { q } = setup();
		const r = (await call(q, "todos.list", {
			projectId: GARDEN,
			mode: "auto",
			includeResolved: false,
		})) as ListResult;
		if (r.kind !== "ok") throw new Error(r.kind);
		expect(r.apiVersion).toBe(PM_API_VERSION);
		expect(r.stamp).toMatch(/^[0-9a-f]{16}$/);
		expect(r.daemon.alive).toBe(true);
		expect(r.view.effective).toBe("project");
		expect(r.view.groups).toHaveLength(1);
		expect(r.view.resolved).toEqual([]);
	});

	test("PM project in auto mode shows all; includeResolved adds the resolved list", async () => {
		const { q } = setup();
		const r = (await call(q, "todos.list", {
			projectId: PM_PROJECT,
			mode: "auto",
			includeResolved: true,
		})) as ListResult;
		if (r.kind !== "ok") throw new Error(r.kind);
		expect(r.view.inPmProject).toBe(true);
		expect(r.view.resolved).toHaveLength(1);
	});

	test("unchanged when since matches", async () => {
		const { q } = setup();
		const params = { projectId: GARDEN, mode: "auto", includeResolved: false };
		const first = (await call(q, "todos.list", params)) as ListResult;
		if (first.kind !== "ok") throw new Error(first.kind);
		const again = (await call(q, "todos.list", { ...params, since: first.stamp })) as ListResult;
		expect(again.kind).toBe("unchanged");
	});

	test("missing, unreadable and schema answers", async () => {
		expect(
			(
				(await call(setup(false).q, "todos.list", {
					projectId: null,
					mode: "all",
					includeResolved: false,
				})) as ListResult
			).kind,
		).toBe("missing");
		const bad = setup(true, (v) => {
			v.schema = 2;
		});
		const r = (await call(bad.q, "todos.list", {
			projectId: null,
			mode: "all",
			includeResolved: false,
		})) as ListResult;
		expect(r).toMatchObject({ kind: "schema", schema: 2 });
		const garbled = setup(false);
		writeFileSync(join(garbled.stateDir, "todos.json"), "{nope");
		expect(
			(
				(await call(garbled.q, "todos.list", {
					projectId: null,
					mode: "all",
					includeResolved: false,
				})) as ListResult
			).kind,
		).toBe("unreadable");
	});

	test("a stale heartbeat reports the daemon down", async () => {
		const { q } = setup(true, (v) => {
			(v.hub as Record<string, unknown>).heartbeat_at = new Date(Date.now() - 60_000).toISOString();
		});
		const r = (await call(q, "todos.list", {
			projectId: null,
			mode: "all",
			includeResolved: false,
		})) as ListResult;
		if (r.kind !== "ok") throw new Error(r.kind);
		expect(r.daemon.alive).toBe(false);
	});

	test("invalid params throw", async () => {
		const { q } = setup();
		await expect(call(q, "todos.list", { projectId: 5, mode: "auto" })).rejects.toThrow(
			"Invalid todos.list params",
		);
		await expect(
			call(q, "todos.list", { projectId: "p", mode: "sideways", includeResolved: false }),
		).rejects.toThrow("Invalid todos.list params");
	});
});

describe("todos.resolve", () => {
	test("writes a click file the daemon reads", async () => {
		const { q, dataDir } = setup();
		const r = (await call(q, "todos.resolve", {
			todoId: "q-20261213T200101Z-studio-a1b2c3",
			action: "answer",
			answer: "no",
		})) as ResolveResult;
		if (!r.ok) throw new Error(r.code);
		const files = readdirSync(join(dataDir, "resolutions"));
		expect(files).toEqual([`${r.id}.json`]);
		const body = JSON.parse(readFileSync(join(dataDir, "resolutions", `${r.id}.json`), "utf8"));
		expect(body).toMatchObject({
			todo_id: "q-20261213T200101Z-studio-a1b2c3",
			action: "answer",
			answer: "no",
			by: "user:panel",
		});
	});

	test("refuses an id PM doesn't list, and invalid input, without writing", async () => {
		const { q, dataDir } = setup();
		const unknown = (await call(q, "todos.resolve", {
			todoId: "q-nope",
			action: "done",
		})) as ResolveResult;
		expect(unknown).toMatchObject({ ok: false, code: "unknown_todo" });
		const noAnswer = (await call(q, "todos.resolve", {
			todoId: "q-20261213T200101Z-studio-a1b2c3",
			action: "answer",
		})) as ResolveResult;
		expect(noAnswer).toMatchObject({ ok: false, code: "invalid", field: "answer" });
		expect(existsSync(join(dataDir, "resolutions"))).toBe(false);
	});

	test("reopen works on resolved items (any status counts)", async () => {
		const { q } = setup();
		const r = (await call(q, "todos.resolve", {
			todoId: "q-20261213T194500Z-studio-0f0f0f",
			action: "reopen",
		})) as ResolveResult;
		expect(r.ok).toBe(true);
	});
});

describe("todos.badge and todos.status", () => {
	test("badge counts open questions in scope; a missing file is 0", async () => {
		expect(await call(setup().q, "todos.badge", { projectId: GARDEN })).toEqual({ count: 1 });
		expect(await call(setup(false).q, "todos.badge", { projectId: GARDEN })).toEqual({
			count: 0,
		});
	});

	test("status names the files and the daemon", async () => {
		const { q, stateDir, dataDir } = setup();
		const s = (await call(q, "todos.status", {})) as Record<string, unknown>;
		expect(s).toMatchObject({
			apiVersion: PM_API_VERSION,
			todosPath: join(stateDir, "todos.json"),
			resolutionsDir: join(dataDir, "resolutions"),
			file: "ok",
			rev: 42,
		});
		expect((s.daemon as { alive: boolean }).alive).toBe(true);
	});
});
