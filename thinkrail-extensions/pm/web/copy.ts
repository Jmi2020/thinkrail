import {
	type RemixiconComponentType,
	RiAlarmWarningLine,
	RiCheckboxCircleLine,
	RiCpuLine,
	RiEyeLine,
	RiLightbulbLine,
	RiLockUnlockLine,
	RiQuestionLine,
	RiScales3Line,
	RiShareForwardLine,
	RiShieldKeyholeLine,
	RiTodoLine,
} from "@remixicon/react";
import type { MessageKey } from "@thinkrail/locales";
import type { Category, Status } from "../api";

/** The session states PM writes; any other is shown as written. */
export const STATE_LABEL = {
	starting: "pm.state.starting",
	working: "pm.state.working",
	idle: "pm.state.idle",
	waiting_permission: "pm.state.waitingPermission",
	waiting_question: "pm.state.waitingQuestion",
	waiting_peer_approval: "pm.state.waitingPeerApproval",
	blocked: "pm.state.blocked",
	done: "pm.state.done",
	gone: "pm.state.gone",
	unknown: "pm.state.unknown",
} as const satisfies Record<string, MessageKey>;

export type KnownState = keyof typeof STATE_LABEL;

export function isKnownState(state: string): state is KnownState {
	return Object.hasOwn(STATE_LABEL, state);
}

export const CATEGORY_LABEL = {
	sudo: "pm.category.sudo",
	permission: "pm.category.permission",
	question: "pm.category.question",
	hardware: "pm.category.hardware",
	review: "pm.category.review",
	finished: "pm.category.finished",
	finding: "pm.category.finding",
	handoff: "pm.category.handoff",
	decision: "pm.category.decision",
	alert: "pm.category.alert",
	other: "pm.category.other",
} as const satisfies Record<Category, MessageKey>;

export const CATEGORY_ICON = {
	sudo: RiShieldKeyholeLine,
	permission: RiLockUnlockLine,
	question: RiQuestionLine,
	hardware: RiCpuLine,
	review: RiEyeLine,
	finished: RiCheckboxCircleLine,
	finding: RiLightbulbLine,
	handoff: RiShareForwardLine,
	decision: RiScales3Line,
	alert: RiAlarmWarningLine,
	other: RiTodoLine,
} as const satisfies Record<Category, RemixiconComponentType>;

export const STATUS_LABEL = {
	done: "pm.status.done",
	answered: "pm.status.answered",
	dismissed: "pm.status.dismissed",
	auto_resolved: "pm.status.autoResolved",
	expired: "pm.status.expired",
	superseded: "pm.status.superseded",
	withdrawn: "pm.status.withdrawn",
} as const satisfies Record<Exclude<Status, "open" | "unknown">, MessageKey>;

/** Shell commands the panel shows; not translated. */
export const DAEMON_START = "launchctl kickstart -k gui/$UID/com.pm.daemon";
export const PM_INSTALL = "pm install --enable";
