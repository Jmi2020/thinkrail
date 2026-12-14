import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Item, makeTodosReader, parseTodos, pmStateDir } from "./todos.ts";

function at<T>(xs: readonly T[], i: number): T {
	const x = xs[i];
	if (x === undefined) throw new Error(`no element ${i}`);
	return x;
}

const GOLDEN = readFileSync(join(import.meta.dir, "fixtures/todos.v1.json"), "utf8");

describe("parseTodos", () => {
	test("reads the golden file the daemon's Rust types write", () => {
		const r = parseTodos(GOLDEN);
		if (r.kind !== "ok") throw new Error(r.kind);
		expect(r.file.rev).toBe(42);
		expect(r.file.hub.machine).toBe("studio");
		expect(r.file.pm.projectIds).toEqual(["11111111-2222-4333-8444-555555555555"]);
		expect(r.file.items).toHaveLength(3);
		const q = at(r.file.items, 0);
		expect(q.category).toBe("question");
		expect(q.assumed).toBe("yes");
		expect(q.options).toEqual(["yes", "no"]);
		expect(q.notes).toHaveLength(2);
		expect(q.askedCount).toBe(2);
		const answered = at(r.file.items, 1);
		expect(answered.status).toBe("answered");
		expect(answered.resolution?.by).toBe("user:panel");
		expect(answered.resolution?.delivered?.to).toBe("uds:/tmp/cc-socks/85339.sock");
		expect(answered.resolution?.deliveryState).toBe("delivered");
		const g = r.file.groups["studio:a0a0a0a0-0000-4000-8000-000000000001"];
		if (!g) throw new Error("group missing");
		expect(g.sessionName).toBe("review-garden-layout");
		expect(g.projectIds).toEqual(["66666666-7777-4888-8999-aaaaaaaaaaaa"]);
	});

	test("schema is checked first", () => {
		const r = parseTodos(JSON.stringify({ schema: 2, items: [] }));
		expect(r).toEqual({ kind: "schema", schema: 2 });
	});

	test("broken JSON is unreadable", () => {
		expect(parseTodos("{nope").kind).toBe("unreadable");
	});

	test("tolerant items: bad ones skipped, unknown values defaulted", () => {
		const base = JSON.parse(GOLDEN);
		base.items = [
			{
				id: "a",
				kind: "action",
				title: "ok",
				created_at: "2026-12-13T20:00:00Z",
				category: "telepathy",
				priority: "critical",
				group: "g",
			},
			{
				id: "b",
				kind: "reminder",
				title: "unknown kind",
				created_at: "2026-12-13T20:00:00Z",
				group: "g",
			},
			{ id: "c", kind: "info", title: "   ", created_at: "2026-12-13T20:00:00Z", group: "g" },
			{
				id: "d",
				kind: "info",
				title: "unknown status",
				created_at: "2026-12-13T20:00:00Z",
				status: "snoozed",
				group: "g",
			},
			{ kind: "info", title: "no id", created_at: "2026-12-13T20:00:00Z", group: "g" },
		];
		const r = parseTodos(JSON.stringify(base));
		if (r.kind !== "ok") throw new Error(r.kind);
		// Items missing an id or a title are skipped; an unknown kind or status (a newer daemon) never hides one.
		expect(r.file.items.map((i: Item) => i.id)).toEqual(["a", "b", "d"]);
		expect(at(r.file.items, 0).category).toBe("other");
		expect(at(r.file.items, 0).priority).toBe("normal");
		expect(at(r.file.items, 0).status).toBe("open");
		expect(at(r.file.items, 1).kind).toBe("action");
		expect(at(r.file.items, 2).status).toBe("unknown");
	});

	test("withdrawn is a known status", () => {
		const base = JSON.parse(GOLDEN);
		base.items[0].status = "withdrawn";
		const r = parseTodos(JSON.stringify(base));
		if (r.kind !== "ok") throw new Error(r.kind);
		expect(at(r.file.items, 0).status).toBe("withdrawn");
	});
});

describe("makeTodosReader", () => {
	test("missing, then ok, cached until the file changes", () => {
		const dir = mkdtempSync(join(tmpdir(), "pm-todos-"));
		try {
			const path = join(dir, "todos.json");
			const read = makeTodosReader(path);
			expect(read().kind).toBe("missing");
			writeFileSync(path, GOLDEN);
			const a = read();
			const b = read();
			expect(a.kind).toBe("ok");
			expect(b).toBe(a); // the same parse, reused
			const changed = JSON.parse(GOLDEN);
			changed.rev = 43;
			writeFileSync(path, JSON.stringify(changed));
			utimesSync(path, new Date(), new Date(Date.now() + 5000));
			const c = read();
			if (c.kind !== "ok") throw new Error(c.kind);
			expect(c.file.rev).toBe(43);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("pmStateDir", () => {
	test("PM_STATE_DIR, then XDG_STATE_HOME/pm, then ~/.local/state/pm", () => {
		expect(pmStateDir({ PM_STATE_DIR: "/s", XDG_STATE_HOME: "/x", HOME: "/h" })).toBe("/s");
		expect(pmStateDir({ XDG_STATE_HOME: "/x", HOME: "/h" })).toBe("/x/pm");
		expect(pmStateDir({ HOME: "/h" })).toBe("/h/.local/state/pm");
	});
});
