import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { badgeCount, scopeTodos } from "./scope.ts";
import { parseTodos, type TodosFile } from "./todos.ts";

/** The element at `i` (it must exist). */
function at<T>(xs: readonly T[], i: number): T {
	const x = xs[i];
	if (x === undefined) throw new Error(`no element ${i}`);
	return x;
}

const PM_PROJECT = "11111111-2222-4333-8444-555555555555";
const GARDEN = "66666666-7777-4888-8999-aaaaaaaaaaaa";

function golden(): TodosFile {
	const r = parseTodos(readFileSync(join(import.meta.dir, "fixtures/todos.v1.json"), "utf8"));
	if (r.kind !== "ok") throw new Error(r.kind);
	return r.file;
}

function item(id: string, group: string, priority: "low" | "normal" | "urgent", createdAt: string) {
	return {
		id,
		kind: "action" as const,
		category: "question" as const,
		title: id,
		options: [],
		blocking: false,
		priority,
		group,
		createdAt,
		status: "open" as const,
		notes: [],
		askedCount: 1,
	};
}

describe("scopeTodos", () => {
	test("auto in the PM project shows every session", () => {
		const v = scopeTodos(golden(), PM_PROJECT, "auto");
		expect(v.inPmProject).toBe(true);
		expect(v.effective).toBe("all");
		expect(v.groups.flatMap((g) => g.items.map((i) => i.id)).sort()).toEqual(
			["q-20261213T200101Z-studio-a1b2c3", "td-20261213T201000Z-studio-777777"].sort(),
		);
	});

	test("auto elsewhere shows only that project's sessions; groups with nothing open are hidden", () => {
		const v = scopeTodos(golden(), "some-other-project", "auto");
		expect(v.inPmProject).toBe(false);
		expect(v.effective).toBe("project");
		expect(v.groups).toEqual([]);
		const a = scopeTodos(golden(), GARDEN, "auto");
		expect(a.groups).toHaveLength(1);
		expect(at(a.groups, 0).title).toBe("studio · review-garden-layout");
		expect(at(a.groups, 0).state).toBe("working");
	});

	test("urgent first, then normal, then low, newest first; No project last", () => {
		const f = golden();
		f.items = [
			item("old-normal", "m:a", "normal", "2026-12-13T10:00:00Z"),
			item("new-normal", "m:a", "normal", "2026-12-13T12:00:00Z"),
			item("low", "m:a", "low", "2026-12-13T13:00:00Z"),
			item("urgent", "m:a", "urgent", "2026-12-13T09:00:00Z"),
			item("loose", "m:cli", "urgent", "2026-12-13T14:00:00Z"),
		];
		f.groups = {
			"m:a": {
				key: "m:a",
				machine: "m",
				kind: "claude",
				sessionName: "a",
				state: "idle",
				lastSeen: "2026-12-13T14:00:00Z",
				projectIds: [GARDEN],
			},
		};
		const v = scopeTodos(f, GARDEN, "all");
		expect(v.groups.map((g) => g.key)).toEqual(["m:a", "m:cli"]);
		expect(at(v.groups, 0).items.map((i) => i.id)).toEqual([
			"urgent",
			"new-normal",
			"old-normal",
			"low",
		]);
		expect(at(v.groups, 1).noProject).toBe(true);
		expect(at(v.groups, 1).title).toBe("No project");
		// The session stays named, so two groups under "No project" can be told apart.
		expect(at(v.groups, 1).session).toBe("m · cli");
		expect(at(v.groups, 0).session).toBe("m · a");
		expect(scopeTodos(f, GARDEN, "project").groups.map((g) => g.key)).toEqual(["m:a"]);
	});

	test("counts and resolved list", () => {
		const v = scopeTodos(golden(), PM_PROJECT, "all");
		expect(v.counts).toEqual({ actions: 1, infos: 1 });
		expect(v.resolved.map((r) => r.id)).toEqual(["q-20261213T194500Z-studio-0f0f0f"]);
		expect(at(v.resolved, 0).groupTitle).toBe("studio · merge-seed-catalog");
		// The panel's resume command needs the session id; a group without one (a job, the CLI) has none.
		expect(at(v.resolved, 0).sessionId).toBe("b0b0b0b0-0000-4000-8000-000000000002");
		const f = golden();
		const answered = f.items.find((i) => i.status === "answered");
		if (!answered) throw new Error("no answered item");
		answered.group = "studio:job:nightly";
		expect(at(scopeTodos(f, PM_PROJECT, "all").resolved, 0).sessionId).toBeUndefined();
	});
});

describe("badgeCount", () => {
	test("open questions in scope", () => {
		expect(badgeCount(golden(), GARDEN, "auto")).toBe(1);
		expect(badgeCount(golden(), "elsewhere", "auto")).toBe(0);
		expect(badgeCount(golden(), PM_PROJECT, "auto")).toBe(1);
	});

	test("an item in a status this panel doesn't know is listed with the open ones but not counted", () => {
		const f = golden();
		const groupKey = at(f.items, 0).group;
		f.items.push({
			...item("q-new-status", groupKey, "normal", "2026-12-13T23:00:00Z"),
			status: "unknown",
			resolution: { action: "snooze", by: "user:panel", at: "2026-12-13T23:01:00Z" },
		});
		const v = scopeTodos(f, null, "all");
		expect(v.groups.flatMap((g) => g.items).map((i) => i.id)).toContain("q-new-status");
		expect(v.resolved.map((r) => r.id)).not.toContain("q-new-status");
		expect(badgeCount(f, null, "all")).toBe(badgeCount(golden(), null, "all"));
	});
});
