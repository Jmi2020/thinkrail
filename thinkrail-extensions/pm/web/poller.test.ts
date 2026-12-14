import { afterEach, describe, expect, jest, test } from "bun:test";
import { LIST, type ListParams, PM_API_VERSION } from "../api";
import { CodedError, group, item, okAnswer, scoped } from "./fixtures.test";
import { POLL_MS, type Poller, type PollSnapshot, startPoller } from "./poller";

interface Call {
	method: string;
	params: ListParams;
	signal: AbortSignal;
	resolve: (value: unknown) => void;
	reject: (error: unknown) => void;
}

interface FakeDocument {
	hidden: boolean;
	listeners: Set<() => void>;
	addEventListener(type: string, listener: () => void): void;
	removeEventListener(type: string, listener: () => void): void;
}

function fakeDocument(): FakeDocument {
	const listeners = new Set<() => void>();
	return {
		hidden: false,
		listeners,
		addEventListener: (_, listener) => listeners.add(listener),
		removeEventListener: (_, listener) => listeners.delete(listener),
	};
}

/** A poller over a query whose answers the test gives by hand. */
function harness(mode: "auto" | "project" | "all" = "auto", projectId = "p1") {
	const calls: Call[] = [];
	const snapshots: PollSnapshot[] = [];
	const poller: Poller = startPoller({
		query: (method, params, signal) =>
			new Promise((resolve, reject) => {
				calls.push({
					method,
					params: params as ListParams,
					signal: signal as AbortSignal,
					resolve,
					reject,
				});
			}),
		params: { projectId, mode },
		onChange: (snapshot) => snapshots.push(snapshot),
		now: () => 5000 + calls.length,
	});
	const last = () => {
		const snapshot = snapshots.at(-1);
		if (!snapshot) throw new Error("no snapshot yet");
		return snapshot;
	};
	const call = (at: number) => {
		const found = calls[at];
		if (!found) throw new Error(`no call ${at}`);
		return found;
	};
	return { calls, snapshots, poller, last, call };
}

/** Lets the query's promise callbacks run. */
const flush = () => Promise.resolve().then(() => Promise.resolve());

const VIEW = scoped([group("m:s1", [item("q1")])]);

afterEach(() => {
	jest.useRealTimers();
	Reflect.deleteProperty(globalThis, "document");
});

describe("the to-do poller", () => {
	test("asks at once for this project, resolved rows included, with no stamp", () => {
		const { calls, poller } = harness();
		expect(calls).toHaveLength(1);
		expect(calls[0]?.method).toBe(LIST);
		expect(calls[0]?.params).toEqual({ projectId: "p1", mode: "auto", includeResolved: true });
		poller.stop();
	});

	test("a workspace without a project asks with projectId null", () => {
		const { calls, poller } = harness("auto", "");
		expect(calls[0]?.params.projectId).toBeNull();
		poller.stop();
	});

	test("asks again 2 s after each answer with the last stamp; unchanged keeps the shown list", async () => {
		jest.useFakeTimers();
		const { calls, poller, last, call } = harness();
		call(0).resolve(okAnswer(VIEW, "s-1"));
		await flush();
		const first = last();
		expect(first.shown).toMatchObject({ kind: "ok", stamp: "s-1", view: VIEW });
		expect(first.problem).toBeNull();
		jest.advanceTimersByTime(POLL_MS - 1);
		expect(calls).toHaveLength(1);
		jest.advanceTimersByTime(1);
		expect(calls).toHaveLength(2);
		expect(call(1).params.since).toBe("s-1");
		call(1).resolve({ apiVersion: PM_API_VERSION, kind: "unchanged", stamp: "s-1" });
		await flush();
		expect(last().shown).toBe(first.shown);
		expect(last().answeredAt).toBeGreaterThan(first.answeredAt ?? 0);
		// The next pause starts only after the answer: not a fixed interval.
		jest.advanceTimersByTime(POLL_MS);
		expect(calls).toHaveLength(3);
		expect(call(2).params.since).toBe("s-1");
		poller.stop();
	});

	test("new params abort the ask in flight and ask at once without a stamp, the list kept meanwhile", async () => {
		jest.useFakeTimers();
		const { calls, poller, last, call } = harness();
		call(0).resolve(okAnswer(VIEW, "s-1"));
		await flush();
		jest.advanceTimersByTime(POLL_MS);
		expect(calls).toHaveLength(2);
		poller.setParams({ projectId: "p1", mode: "all" });
		expect(call(1).signal.aborted).toBe(true);
		expect(calls).toHaveLength(3);
		expect(call(2).params).toEqual({ projectId: "p1", mode: "all", includeResolved: true });
		expect(last().busy).toBe(true);
		expect(last().shown).toMatchObject({ kind: "ok", view: VIEW });
		// The aborted ask answering late changes nothing.
		call(1).resolve(okAnswer(scoped([]), "late"));
		call(1).reject(new CodedError("EXTENSION_DISABLED"));
		await flush();
		expect(last().busy).toBe(true);
		expect(last().problem).toBeNull();
		const all = scoped(VIEW.groups, { effective: "all" });
		call(2).resolve(okAnswer(all, "s-2"));
		await flush();
		expect(last()).toMatchObject({ busy: false, shown: { kind: "ok", stamp: "s-2", view: all } });
		// The same params again ask nothing.
		poller.setParams({ projectId: "p1", mode: "all" });
		expect(calls).toHaveLength(3);
		poller.stop();
	});

	test("the extension switched off or an older host stop the loop until Retry", async () => {
		jest.useFakeTimers();
		for (const [code, problem] of [
			["EXTENSION_DISABLED", "disabled"],
			["UNKNOWN_EXTENSION_QUERY", "updateHost"],
		] as const) {
			const { calls, poller, last, call } = harness();
			call(0).reject(new CodedError(code));
			await flush();
			expect(last()).toMatchObject({ problem, busy: false, shown: null });
			jest.advanceTimersByTime(POLL_MS * 20);
			expect(calls).toHaveLength(1);
			poller.retry();
			expect(last()).toMatchObject({ problem: null, busy: true });
			expect(calls).toHaveLength(2);
			call(1).resolve(okAnswer(VIEW));
			await flush();
			expect(last()).toMatchObject({ problem: null, busy: false, shown: { kind: "ok" } });
			poller.stop();
		}
	});

	test("a failure keeps asking, backing off from 2 s doubling to 30 s, until an answer resets it", async () => {
		jest.useFakeTimers();
		const { calls, poller, last, call } = harness();
		call(0).reject(new CodedError("INTERNAL"));
		await flush();
		expect(last()).toMatchObject({ problem: "failed", busy: false });
		// After failure n (1-based) the next ask comes min(2 s × 2^(n-1), 30 s) later.
		const waits = [2000, 4000, 8000, 16000, 30000, 30000];
		for (const [n, wait] of waits.entries()) {
			jest.advanceTimersByTime(wait - 1);
			expect(calls).toHaveLength(n + 1);
			jest.advanceTimersByTime(1);
			expect(calls).toHaveLength(n + 2);
			if (n < waits.length - 1) {
				call(n + 1).reject(new Error("socket closed"));
				await flush();
				expect(last()).toMatchObject({ problem: "failed" });
			}
		}
		call(6).resolve(okAnswer(VIEW));
		await flush();
		expect(last()).toMatchObject({ problem: null, shown: { kind: "ok" } });
		jest.advanceTimersByTime(POLL_MS);
		expect(calls).toHaveLength(8);
		call(7).reject(new Error("blip"));
		await flush();
		jest.advanceTimersByTime(POLL_MS);
		expect(calls).toHaveLength(9);
		poller.stop();
	});

	test("a failure over a shown list keeps the list; Retry forgets the stamp", async () => {
		jest.useFakeTimers();
		const { poller, last, call } = harness();
		call(0).resolve(okAnswer(VIEW, "s-1"));
		await flush();
		jest.advanceTimersByTime(POLL_MS);
		call(1).reject(new Error("socket closed"));
		await flush();
		expect(last()).toMatchObject({ problem: "failed", shown: { kind: "ok", view: VIEW } });
		poller.retry();
		expect(call(2).params.since).toBeUndefined();
		poller.stop();
	});

	test("an answer of another API version or shape reads as an older host and stops", async () => {
		jest.useFakeTimers();
		for (const answer of [
			{ ...okAnswer(VIEW), apiVersion: PM_API_VERSION + 1 },
			{ apiVersion: PM_API_VERSION, kind: "brand-new" },
			{ apiVersion: PM_API_VERSION, kind: "ok", stamp: "s" },
			null,
		]) {
			const { calls, poller, last, call } = harness();
			call(0).resolve(answer);
			await flush();
			expect(last().problem).toBe("updateHost");
			jest.advanceTimersByTime(POLL_MS * 3);
			expect(calls).toHaveLength(1);
			poller.stop();
		}
	});

	test("missing, unreadable and schema answers are shown, keep polling and drop the stamp", async () => {
		jest.useFakeTimers();
		const { poller, last, call } = harness();
		call(0).resolve(okAnswer(VIEW, "s-1"));
		await flush();
		jest.advanceTimersByTime(POLL_MS);
		call(1).resolve({ apiVersion: PM_API_VERSION, kind: "missing", todosPath: "/s/todos.json" });
		await flush();
		expect(last().shown).toEqual({ kind: "missing", todosPath: "/s/todos.json" });
		jest.advanceTimersByTime(POLL_MS);
		expect(call(2).params.since).toBeUndefined();
		call(2).resolve({
			apiVersion: PM_API_VERSION,
			kind: "unreadable",
			todosPath: "/s/todos.json",
			error: "EACCES",
		});
		await flush();
		expect(last().shown).toEqual({
			kind: "unreadable",
			todosPath: "/s/todos.json",
			error: "EACCES",
		});
		jest.advanceTimersByTime(POLL_MS);
		call(3).resolve({ apiVersion: PM_API_VERSION, kind: "schema", schema: 2 });
		await flush();
		expect(last().shown).toEqual({ kind: "schema", schema: 2 });
		poller.stop();
	});

	test("a poll that came due while the page was hidden runs when it shows again", async () => {
		jest.useFakeTimers();
		const document = fakeDocument();
		Object.defineProperty(globalThis, "document", { value: document, configurable: true });
		const { calls, poller, call } = harness();
		call(0).resolve(okAnswer(VIEW));
		await flush();
		document.hidden = true;
		jest.advanceTimersByTime(POLL_MS * 10);
		expect(calls).toHaveLength(1);
		document.hidden = false;
		for (const listener of document.listeners) listener();
		expect(calls).toHaveLength(2);
		// Showing again with nothing due asks nothing.
		for (const listener of document.listeners) listener();
		expect(calls).toHaveLength(2);
		poller.stop();
		expect(document.listeners.size).toBe(0);
	});

	test("refresh asks now, keeping the stamp; stop aborts and ends polling", async () => {
		jest.useFakeTimers();
		const { calls, poller, call } = harness();
		call(0).resolve(okAnswer(VIEW, "s-1"));
		await flush();
		poller.refresh();
		expect(calls).toHaveLength(2);
		expect(call(1).params.since).toBe("s-1");
		poller.stop();
		expect(call(1).signal.aborted).toBe(true);
		jest.advanceTimersByTime(POLL_MS * 5);
		poller.refresh();
		poller.retry();
		expect(calls).toHaveLength(2);
	});
});
