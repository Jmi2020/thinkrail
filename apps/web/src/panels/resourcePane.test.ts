import { expect, test } from "bun:test";
import type { ResourceMeta } from "@thinkrail/contracts";
import { fileTabContent, fileTabResource } from "./resourcePane";

const png: ResourceMeta = { hash: "h", byteLength: 10, text: false, mime: "image/png" };
const markdown: ResourceMeta = { hash: "m", byteLength: 6, text: true, mime: "text/markdown" };

test("a file outside the workspace keeps its text description but drops a byte-only media type", () => {
	const outside = { workspaceId: "w1", path: "/elsewhere/logo.png", external: true as const };
	expect(fileTabResource({ ...outside, meta: markdown })).toMatchObject({
		text: true,
		mime: "text/markdown",
	});
	const bytes = fileTabResource({ ...outside, meta: png });
	expect(bytes).toMatchObject({ workspaceId: "w1", text: false, byteLength: 10 });
	expect(bytes.mime).toBeUndefined();
	expect(fileTabResource({ workspaceId: "w1", path: "logo.png", meta: png }).mime).toBe(
		"image/png",
	);
});

test("a file outside the workspace never asks the host's worktree byte route", () => {
	expect(
		fileTabContent({
			workspaceId: "w1",
			path: "/elsewhere/logo.png",
			content: "",
			meta: png,
			external: true,
		}),
	).toEqual({ kind: "absent" });
	expect(
		fileTabContent({
			workspaceId: "w1",
			path: "/elsewhere/a.md",
			content: "# a\n",
			meta: markdown,
			external: true,
		}),
	).toEqual({ kind: "text", text: "# a\n", hash: "m" });
});
