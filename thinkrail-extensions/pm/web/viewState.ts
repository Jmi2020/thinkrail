import type { ScopeMode } from "../api";

/** All items, actions only ("Need to do") or infos only ("Need to know"). */
export type Filter = "all" | "actions" | "infos";

/** What a tab keeps across remounts (`PanelHost.viewState`). */
export interface TodosViewState {
	readonly mode: ScopeMode;
	readonly filter: Filter;
	readonly resolvedOpen: boolean;
}

export const DEFAULT_VIEW: TodosViewState = { mode: "auto", filter: "all", resolvedOpen: false };

const MODES: readonly ScopeMode[] = ["auto", "project", "all"];
const FILTERS: readonly Filter[] = ["all", "actions", "infos"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The saved view state, field by field: a field of the wrong shape falls back to its default. */
export function readViewState(value: unknown): TodosViewState {
	if (!isRecord(value)) return DEFAULT_VIEW;
	return {
		mode: MODES.find((mode) => mode === value.mode) ?? DEFAULT_VIEW.mode,
		filter: FILTERS.find((filter) => filter === value.filter) ?? DEFAULT_VIEW.filter,
		resolvedOpen: value.resolvedOpen === true,
	};
}

/**
 * The mode to keep when the user picks a scope: `auto` when that is what auto shows here (all sessions in the
 * PM project, this project elsewhere), so the tab follows the project if it becomes the PM project or stops
 * being it. Before the first list (`inPmProject: null`) the pick is kept as is.
 */
export function chooseScope(pick: "project" | "all", inPmProject: boolean | null): ScopeMode {
	if (inPmProject === null) return pick;
	return pick === (inPmProject ? "all" : "project") ? "auto" : pick;
}
