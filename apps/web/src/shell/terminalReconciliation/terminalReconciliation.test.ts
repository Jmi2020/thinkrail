import { describe, expect, test } from "bun:test";
import type { LayoutAttention } from "../../lib";
import type { LayoutTerminalTab, WorkspaceLayoutDocument } from "../layout";
import { findTabLocation, toolTab } from "../layout";
import { placeRecoveredTerminal, refreshTerminalNames } from "./terminalReconciliation";

function document(): WorkspaceLayoutDocument {
	return {
		version: 2,
		center: { kind: "group", id: "center", tabs: [] },
		left: { visible: false, width: 0.18, groups: [] },
		right: { visible: false, width: 0.28, groups: [] },
		bottom: {
			visible: false,
			height: 0.3,
			alignment: "center",
			groups: [
				{ id: "bottom-one", weight: 0.5, folded: false, tabs: [] },
				{ id: "bottom-two", weight: 0.5, folded: false, tabs: [toolTab("plan")] },
			],
		},
		toolRestoreTargets: {},
	};
}

const attention: LayoutAttention = {
	selectedByGroup: {},
	lastFocusedCenterGroupId: "center",
	lastFocusedSideGroupId: { bottom: "bottom-two" },
	navigationClockByGroup: { center: 0 },
};

const terminal: LayoutTerminalTab = {
	kind: "terminal",
	id: "terminal:recovered",
	name: "Recovered",
	tabKey: "recovered",
};

describe("recovered terminal placement", () => {
	test("uses the last-focused surviving bottom pane that holds no tools, without revealing the region", () => {
		const result = placeRecoveredTerminal(document(), attention, terminal);
		expect(findTabLocation(result.document, terminal.id)).toEqual({
			area: "bottom",
			groupId: "bottom-one",
		});
		expect(result.document.bottom.visible).toBe(false);
		const preferred = document();
		const first = preferred.bottom.groups[0];
		if (!first) throw new Error("missing bottom pane");
		first.tabs = [];
		const second = preferred.bottom.groups[1];
		if (!second) throw new Error("missing bottom pane");
		second.tabs = [];
		expect(
			findTabLocation(placeRecoveredTerminal(preferred, attention, terminal).document, terminal.id),
		).toEqual({ area: "bottom", groupId: "bottom-two" });
	});

	test("uses an existing center group without reshaping when bottom has no group", () => {
		const empty = document();
		empty.bottom.groups = [];
		const result = placeRecoveredTerminal(empty, attention, terminal);
		expect(findTabLocation(result.document, terminal.id)).toEqual({
			area: "center",
			groupId: "center",
		});
		expect(result.document.bottom.groups).toHaveLength(0);
	});
});

describe("terminal names", () => {
	const nameOf = (placed: WorkspaceLayoutDocument) =>
		placed.bottom.groups.flatMap((group) => group.tabs).find((tab) => tab.id === terminal.id)?.name;
	const catalog = { tabKey: "recovered", workspaceId: "w", title: "Terminal 3" };

	test("a tab shows the session it runs, then its own title again, without moving", () => {
		const placed = placeRecoveredTerminal(document(), attention, terminal).document;
		const named = refreshTerminalNames(placed, [{ ...catalog, sessionName: "Fix the login test" }]);
		expect(nameOf(named)).toBe("Fix the login test");
		expect(findTabLocation(named, terminal.id)).toEqual(findTabLocation(placed, terminal.id));
		expect(named.bottom.visible).toBe(false);
		expect(nameOf(refreshTerminalNames(named, [catalog]))).toBe("Terminal 3");
	});

	test("nothing to rename keeps the same document, so nothing is committed", () => {
		const placed = placeRecoveredTerminal(document(), attention, terminal).document;
		expect(refreshTerminalNames(placed, [{ ...catalog, title: "Recovered" }])).toBe(placed);
		expect(refreshTerminalNames(placed, [{ ...catalog, tabKey: "elsewhere" }])).toBe(placed);
	});
});
