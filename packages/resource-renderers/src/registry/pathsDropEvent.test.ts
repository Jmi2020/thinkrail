import { describe, expect, it } from "bun:test";
import { PathsDropEvent } from "./pathsDropEvent";

describe("PathsDropEvent", () => {
	it("carries the paths and the client point, bubbling and cancelable", () => {
		const event = new PathsDropEvent(["/a", "/b c"], 12, 34.5);
		expect(event.type).toBe(PathsDropEvent.type);
		expect(event.paths).toEqual(["/a", "/b c"]);
		expect([event.clientX, event.clientY]).toEqual([12, 34.5]);
		expect([event.bubbles, event.cancelable]).toEqual([true, true]);
	});

	it("reaches an ancestor's capture listener and reports whether a view claimed it", () => {
		const ancestor = new EventTarget();
		const seen: string[] = [];
		ancestor.addEventListener(
			PathsDropEvent.type,
			(event) => {
				if (event instanceof PathsDropEvent) seen.push(event.paths.join());
				event.preventDefault();
			},
			true,
		);
		const event = new PathsDropEvent(["/a"], 0, 0);
		ancestor.dispatchEvent(event);
		expect(seen).toEqual(["/a"]);
		expect(event.defaultPrevented).toBe(true);
	});
});
