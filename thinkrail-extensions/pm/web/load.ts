import type { PanelHost } from "@thinkrail/extension-api/web";
import {
	type ListParams,
	type ListResult,
	PM_API_VERSION,
	RESOLVE,
	type ResolveParams,
	type ScopeMode,
} from "../api";

/** Why the panel can't show a list: the extension is off, the host is older, or the query failed. */
export type Problem = "disabled" | "updateHost" | "failed";

export type ResolveOutcome =
	| { kind: "ok" }
	| { kind: "refused"; message: string }
	| { kind: "failed" };

export function hostServesThisVersion(host: Pick<PanelHost, "hostApiVersion">): boolean {
	return host.hostApiVersion === PM_API_VERSION;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The list params: resolved rows always come along, since the collapsed section shows their count. */
export function listParams(projectId: string, mode: ScopeMode, since: string | null): ListParams {
	return {
		projectId: projectId === "" ? null : projectId,
		mode,
		includeResolved: true,
		...(since === null ? {} : { since }),
	};
}

function isView(value: unknown): boolean {
	return (
		isObject(value) &&
		Array.isArray(value.groups) &&
		Array.isArray(value.resolved) &&
		isObject(value.counts) &&
		(value.effective === "project" || value.effective === "all")
	);
}

/** A `todos.list` answer of this panel's API version, else null (another version, or a shape it can't read). */
export function readListResult(value: unknown): ListResult | null {
	if (!isObject(value) || value.apiVersion !== PM_API_VERSION) return null;
	switch (value.kind) {
		case "ok":
			return typeof value.stamp === "string" && isObject(value.daemon) && isView(value.view)
				? (value as ListResult)
				: null;
		case "unchanged":
			return typeof value.stamp === "string" ? (value as ListResult) : null;
		case "missing":
			return typeof value.todosPath === "string" ? (value as ListResult) : null;
		case "unreadable":
			return typeof value.todosPath === "string" ? (value as ListResult) : null;
		case "schema":
			return value as ListResult;
		default:
			return null;
	}
}

export function problemOf(error: unknown): Problem {
	const code = isObject(error) ? error.code : undefined;
	if (code === "EXTENSION_DISABLED") return "disabled";
	if (code === "UNKNOWN_EXTENSION_QUERY") return "updateHost";
	return "failed";
}

/** Sends one click to PM; a refusal carries the server's message, anything else unexpected is a failure. */
export async function resolveTodo(
	host: Pick<PanelHost, "query">,
	params: ResolveParams,
): Promise<ResolveOutcome> {
	let value: unknown;
	try {
		value = await host.query(RESOLVE, params);
	} catch {
		return { kind: "failed" };
	}
	if (isObject(value) && value.ok === true) return { kind: "ok" };
	if (isObject(value) && value.ok === false && typeof value.message === "string")
		return { kind: "refused", message: value.message };
	return { kind: "failed" };
}
