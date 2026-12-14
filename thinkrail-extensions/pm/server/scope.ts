// Which to-dos a panel shows: the PM project's panel shows every session; any other project's panel shows its
// own sessions; "No project" groups come last (PM-SPEC.md §11.3).

import type { Group, GroupView, Item, Priority, ScopedView, ScopeMode, TodosFile } from "../api.ts";

export type { GroupView, ResolvedRow, ScopedView, ScopeMode } from "../api.ts";

const RESOLVED_LIMIT = 50;
const RANK: Record<Priority, number> = { urgent: 0, normal: 1, low: 2 };

/** Urgent, then normal, then low; newest first within a priority. */
function byPriorityThenNewest(a: Item, b: Item): number {
	return RANK[a.priority] - RANK[b.priority] || b.createdAt.localeCompare(a.createdAt);
}

export function groupTitle(key: string, group: Group | undefined, item?: Item): string {
	if (!group) {
		const machine = key.split(":")[0] ?? "";
		const name = item?.group.split(":").slice(1).join(":") ?? key;
		return `${machine} · ${name}`;
	}
	return `${group.machine} · ${group.sessionName ?? group.jobId ?? group.kind}`;
}

/** Listed with the open items: open ones, and ones in a status this panel doesn't know (never hidden). */
function listedOpen(it: Item): boolean {
	return it.status === "open" || it.status === "unknown";
}

export function scopeTodos(file: TodosFile, projectId: string | null, mode: ScopeMode): ScopedView {
	const inPmProject = projectId !== null && file.pm.projectIds.includes(projectId);
	const effective = mode === "all" || (mode === "auto" && inPmProject) ? "all" : "project";
	const inScope = (groupKey: string) => {
		const ids = file.groups[groupKey]?.projectIds ?? [];
		if (effective === "all") return true;
		return projectId !== null && ids.includes(projectId);
	};
	const buckets = new Map<string, Item[]>();
	for (const it of file.items) {
		if (!listedOpen(it) || !inScope(it.group)) continue;
		const list = buckets.get(it.group) ?? [];
		list.push(it);
		buckets.set(it.group, list);
	}
	const groups: GroupView[] = [...buckets.entries()].map(([key, items]) => {
		items.sort(byPriorityThenNewest);
		const g = file.groups[key];
		const noProject = (g?.projectIds.length ?? 0) === 0;
		const session = groupTitle(key, g, items[0]);
		return {
			key,
			title: noProject ? "No project" : session,
			session,
			state: g?.state ?? "unknown",
			noProject,
			items,
		};
	});
	// Every listed group has at least one item (empty ones are never created).
	const first = (g: GroupView) => g.items[0] as Item;
	groups.sort(
		(a, b) => Number(a.noProject) - Number(b.noProject) || byPriorityThenNewest(first(a), first(b)),
	);
	const resolved = file.items
		.filter((it) => !listedOpen(it) && it.resolution && inScope(it.group))
		.sort((a, b) => (b.resolution?.at ?? "").localeCompare(a.resolution?.at ?? ""))
		.slice(0, RESOLVED_LIMIT)
		.map((it) => ({
			...it,
			groupTitle: groupTitle(it.group, file.groups[it.group], it),
			sessionId: file.groups[it.group]?.sessionId,
		}));
	const open = groups.flatMap((g) => g.items);
	return {
		inPmProject,
		effective,
		groups,
		resolved,
		counts: {
			actions: open.filter((i) => i.kind === "action").length,
			infos: open.filter((i) => i.kind === "info").length,
		},
	};
}

/** The rail badge: open questions in scope. */
export function badgeCount(file: TodosFile, projectId: string | null, mode: ScopeMode): number {
	return scopeTodos(file, projectId, mode)
		.groups.flatMap((g) => g.items)
		.filter((i) => i.status === "open" && i.kind === "action" && i.category === "question").length;
}
