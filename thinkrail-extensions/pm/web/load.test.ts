import { describe, expect, test } from "bun:test";
import { PM_API_VERSION, RESOLVE } from "../api";
import { CodedError, fakeHost, okAnswer, scoped } from "./fixtures.test";
import { hostServesThisVersion, listParams, problemOf, readListResult, resolveTodo } from "./load";

describe("reading answers", () => {
	test("the host serves this panel only at its API version", () => {
		expect(hostServesThisVersion(fakeHost())).toBe(true);
		expect(hostServesThisVersion(fakeHost({ hostApiVersion: PM_API_VERSION + 1 }))).toBe(false);
		expect(hostServesThisVersion(fakeHost({ hostApiVersion: undefined }))).toBe(false);
	});

	test("list params always include resolved rows; a stamp only when there is one", () => {
		expect(listParams("p1", "auto", null)).toEqual({
			projectId: "p1",
			mode: "auto",
			includeResolved: true,
		});
		expect(listParams("", "all", "abc")).toEqual({
			projectId: null,
			mode: "all",
			includeResolved: true,
			since: "abc",
		});
	});

	test("each answer kind of this version reads; another version or shape doesn't", () => {
		const ok = okAnswer(scoped([]));
		expect(readListResult(ok)).toEqual(ok as never);
		const kinds = [
			{ kind: "unchanged", stamp: "s" },
			{ kind: "missing", todosPath: "/t" },
			{ kind: "unreadable", todosPath: "/t", error: "e" },
			{ kind: "schema", schema: 2 },
		];
		for (const answer of kinds) {
			expect(readListResult({ apiVersion: PM_API_VERSION, ...answer })).not.toBeNull();
		}
		for (const bad of [
			null,
			"ok",
			[],
			{ ...ok, apiVersion: 2 },
			{ ...ok, view: { groups: [] } },
			{ ...ok, daemon: null },
			{ apiVersion: PM_API_VERSION, kind: "unchanged" },
			{ apiVersion: PM_API_VERSION, kind: "missing" },
			{ apiVersion: PM_API_VERSION, kind: "other" },
		]) {
			expect(readListResult(bad)).toBeNull();
		}
	});

	test("query errors map to the panel's states by code", () => {
		expect(problemOf(new CodedError("EXTENSION_DISABLED"))).toBe("disabled");
		expect(problemOf(new CodedError("UNKNOWN_EXTENSION_QUERY"))).toBe("updateHost");
		expect(problemOf(new CodedError("INTERNAL"))).toBe("failed");
		expect(problemOf(new Error("socket closed"))).toBe("failed");
		expect(problemOf(undefined)).toBe("failed");
	});
});

describe("resolving", () => {
	test("sends the click and reads ok, a refusal with its message, or a failure", async () => {
		const sent: unknown[] = [];
		const answering = (value: unknown) =>
			fakeHost({
				query: (method, params) => {
					sent.push([method, params]);
					return Promise.resolve(value);
				},
			});
		const params = { todoId: "q1", action: "answer" as const, answer: "yes" };
		expect(
			await resolveTodo(answering({ apiVersion: 1, ok: true, id: "x", at: "t" }), params),
		).toEqual({ kind: "ok" });
		expect(sent).toEqual([[RESOLVE, params]]);
		expect(
			await resolveTodo(
				answering({ apiVersion: 1, ok: false, code: "unknown_todo", message: "Gone." }),
				params,
			),
		).toEqual({ kind: "refused", message: "Gone." });
		expect(await resolveTodo(answering({ ok: false }), params)).toEqual({ kind: "failed" });
		expect(await resolveTodo(answering(null), params)).toEqual({ kind: "failed" });
		const throwing = fakeHost({ query: () => Promise.reject(new CodedError("INTERNAL")) });
		expect(await resolveTodo(throwing, params)).toEqual({ kind: "failed" });
	});
});
