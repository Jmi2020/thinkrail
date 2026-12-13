import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClickError, type ClickField, contentStamp, writeResolution } from "./clicks.ts";

function withDir(fn: (dir: string) => void) {
	const dir = mkdtempSync(join(tmpdir(), "pm-clicks-"));
	try {
		fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("writeResolution", () => {
	test("writes one JSON file the daemon's PanelResolution reads; no temp file left", () => {
		withDir((dir) => {
			const out = join(dir, "resolutions");
			const now = new Date("2026-12-13T20:00:00Z");
			const r = writeResolution(
				out,
				{ todoId: "q-1", action: "answer", answer: "B", note: "  " },
				now,
			);
			expect(r.id).toMatch(/^20261213T200000Z-panel-[0-9a-f]{6}$/);
			expect(r.at).toBe("2026-12-13T20:00:00.000Z");
			const files = readdirSync(out);
			expect(files).toEqual([`${r.id}.json`]);
			const body = JSON.parse(readFileSync(join(out, `${r.id}.json`), "utf8"));
			expect(body).toEqual({
				v: 1,
				id: r.id,
				todo_id: "q-1",
				action: "answer",
				note: null,
				answer: "B",
				at: r.at,
				by: "user:panel",
			});
		});
	});

	test("validation", () => {
		withDir((dir) => {
			const bad: Array<[Parameters<typeof writeResolution>[1], ClickField]> = [
				[{ todoId: " ", action: "done" }, "id"],
				[{ todoId: "x".repeat(257), action: "done" }, "id"],
				[{ todoId: "q\u0001", action: "done" }, "id"],
				[{ todoId: "q-1", action: "answer" }, "answer"],
				[{ todoId: "q-1", action: "answer", answer: "   " }, "answer"],
				[{ todoId: "q-1", action: "done", note: "n".repeat(4001) }, "note"],
				// biome-ignore lint/suspicious/noExplicitAny: an invalid action on purpose
				[{ todoId: "q-1", action: "explode" as any }, "action"],
			];
			for (const [input, field] of bad) {
				expect(() => writeResolution(dir, input)).toThrow(ClickError);
				try {
					writeResolution(dir, input);
				} catch (e) {
					expect((e as ClickError).field).toBe(field);
				}
			}
			expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
		});
	});

	test("two clicks in the same second get different names", () => {
		withDir((dir) => {
			const now = new Date("2026-12-13T20:00:00Z");
			const a = writeResolution(dir, { todoId: "q-1", action: "done" }, now);
			const b = writeResolution(dir, { todoId: "q-2", action: "done" }, now);
			expect(a.id).not.toBe(b.id);
			expect(
				readdirSync(dir)
					.filter((f) => !f.startsWith("."))
					.sort(),
			).toEqual([`${a.id}.json`, `${b.id}.json`].sort());
		});
	});

	test("no colons in names (valid on every OS)", () => {
		withDir((dir) => {
			const r = writeResolution(dir, { todoId: "q-1", action: "dismiss" });
			expect(r.id.includes(":")).toBe(false);
		});
	});
});

describe("contentStamp", () => {
	test("16 hex chars, stable, and sensitive to content", () => {
		const a = contentStamp({ x: 1, y: [1, 2] });
		expect(a).toMatch(/^[0-9a-f]{16}$/);
		expect(contentStamp({ x: 1, y: [1, 2] })).toBe(a);
		expect(contentStamp({ x: 2, y: [1, 2] })).not.toBe(a);
	});
});
