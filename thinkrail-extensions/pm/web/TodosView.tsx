import { RiErrorWarningLine } from "@remixicon/react";
import { localeOf, useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { ToggleSegment } from "@thinkrail/ui/toggle-segment";
import { cn } from "@thinkrail/ui/utils";
import { type ReactNode, useId } from "react";
import type { GroupView, ScopedView } from "../api";
import { CommandBlock } from "./CommandBlock";
import { DAEMON_START, isKnownState, PM_INSTALL, STATE_LABEL } from "./copy";
import { filterGroups, formatAgo, heartbeatAge, schemaText, stateTone } from "./model";
import type { PendingMap } from "./pending";
import type { PollSnapshot, Shown } from "./poller";
import { ResolvedSection } from "./Resolved";
import { type OnResolve, TodoCard } from "./TodoCard";
import type { Filter, TodosViewState } from "./viewState";

/** What the panel's controls do; the panel wires them to its poller, view state and clicks. */
export interface TodosActions {
	readonly scope: (pick: "project" | "all") => void;
	readonly filter: (filter: Filter) => void;
	readonly resolvedOpen: (open: boolean) => void;
	readonly retry: () => void;
	readonly resolve: OnResolve;
}

export interface TodosViewProps {
	/** The host serves this panel's API version. */
	readonly versionOk: boolean;
	readonly snapshot: PollSnapshot;
	readonly view: TodosViewState;
	readonly pending: PendingMap;
	readonly actions: TodosActions;
}

function Notice({ testId, children }: { testId: string; children: ReactNode }) {
	return (
		<div
			data-testid={testId}
			className="flex flex-col items-center justify-center gap-8 p-16 text-center tr-text-ui text-text-muted"
		>
			{children}
		</div>
	);
}

function Failed({ onRetry }: { onRetry: () => void }) {
	const t = useT();
	return (
		<Notice testId="pm-failed">
			<p>{t("pm.empty.failed")}</p>
			<Button variant="outline" size="m" onClick={onRetry}>
				{t("common.retry")}
			</Button>
		</Notice>
	);
}

/** A failed poll over a list still shown: the list stays, with Retry above it. */
function FailedBar({ onRetry }: { onRetry: () => void }) {
	const t = useT();
	return (
		<div
			role="alert"
			data-testid="pm-failed"
			className="flex items-center gap-8 border-border-default border-b bg-feedback-error-subtle px-16 py-6"
		>
			<RiErrorWarningLine aria-hidden className="size-16 shrink-0 text-feedback-error" />
			<span className="min-w-0 flex-1 tr-text-ui text-text-default">{t("pm.empty.failed")}</span>
			<Button variant="outline" size="s" onClick={onRetry}>
				{t("common.retry")}
			</Button>
		</div>
	);
}

function FileState({ shown }: { shown: Exclude<Shown, { kind: "ok" }> }) {
	const t = useT();
	switch (shown.kind) {
		case "missing":
			return (
				<Notice testId="pm-missing">
					<p className="tr-text-emphasis text-text-default">{t("pm.empty.missing")}</p>
					<p>{t("pm.empty.missingStart")}</p>
					<div className="w-full max-w-480 text-left">
						<CommandBlock text={PM_INSTALL} />
					</div>
					<p className="break-all tr-text-metadata text-text-subtle">
						{t("pm.empty.missingPath", { path: shown.todosPath })}
					</p>
				</Notice>
			);
		case "unreadable":
			return (
				<Notice testId="pm-unreadable">
					<p>{t("pm.empty.unreadable")}</p>
					<p className="break-all tr-text-metadata text-text-subtle">{shown.todosPath}</p>
				</Notice>
			);
		case "schema":
			return (
				<Notice testId="pm-schema">
					<p>{t("pm.empty.schema", { schema: schemaText(shown.schema) })}</p>
				</Notice>
			);
	}
}

function DaemonBanner({ ageMs }: { ageMs: number | null }) {
	const t = useT();
	return (
		<div
			role="alert"
			data-testid="pm-daemon-down"
			className="flex flex-col gap-6 border-feedback-warning-muted border-b bg-feedback-warning-subtle px-16 py-8"
		>
			<p className="tr-text-ui text-text-default">{t("pm.daemon.down")}</p>
			<CommandBlock text={DAEMON_START} />
			<p className="tr-text-metadata text-text-muted">
				{ageMs === null
					? t("pm.daemon.noHeartbeat")
					: t("pm.daemon.lastHeartbeat", { ago: formatAgo(localeOf(t), ageMs) })}
			</p>
		</div>
	);
}

function Toolbar({
	list,
	filter,
	actions,
}: {
	list: ScopedView;
	filter: Filter;
	actions: TodosActions;
}) {
	const t = useT();
	return (
		<div className="flex shrink-0 flex-wrap items-center gap-8 border-border-default border-b px-16 py-6">
			<fieldset aria-label={t("pm.toolbar.scope")} className="flex items-center gap-4">
				<ToggleSegment
					testid="pm-scope-project"
					label={t("pm.toolbar.thisProject")}
					active={list.effective === "project"}
					onClick={() => actions.scope("project")}
				/>
				<ToggleSegment
					testid="pm-scope-all"
					label={t("pm.toolbar.allSessions")}
					active={list.effective === "all"}
					onClick={() => actions.scope("all")}
				/>
			</fieldset>
			<fieldset aria-label={t("pm.toolbar.filter")} className="ml-auto flex items-center gap-4">
				<ToggleSegment
					testid="pm-filter-all"
					label={t("pm.toolbar.all")}
					active={filter === "all"}
					onClick={() => actions.filter("all")}
				/>
				<ToggleSegment
					testid="pm-filter-actions"
					label={t("pm.toolbar.needToDo", { count: list.counts.actions })}
					active={filter === "actions"}
					onClick={() => actions.filter("actions")}
				/>
				<ToggleSegment
					testid="pm-filter-infos"
					label={t("pm.toolbar.needToKnow", { count: list.counts.infos })}
					active={filter === "infos"}
					onClick={() => actions.filter("infos")}
				/>
			</fieldset>
		</div>
	);
}

const TONE_CLASS = {
	warning: "bg-feedback-warning-subtle text-feedback-warning",
	info: "bg-feedback-info-subtle text-feedback-info",
	neutral: "bg-control-bg text-text-muted",
} as const;

function StateBadge({ state }: { state: string }) {
	const t = useT();
	return (
		<span
			data-testid="pm-state"
			data-tone={stateTone(state)}
			className={cn(
				"inline-flex shrink-0 items-center rounded-full px-4 tr-text-label-pill",
				TONE_CLASS[stateTone(state)],
			)}
		>
			{isKnownState(state) ? t(STATE_LABEL[state]) : state}
		</span>
	);
}

function Group({
	group,
	pending,
	onResolve,
}: {
	group: GroupView;
	pending: PendingMap;
	onResolve: OnResolve;
}) {
	const t = useT();
	const headingId = useId();
	return (
		<section aria-labelledby={headingId} data-testid="pm-group" className="flex flex-col gap-8">
			<header className="flex min-w-0 items-center gap-8">
				<h3 id={headingId} className="min-w-0 truncate tr-text-emphasis text-text-default">
					{group.noProject ? t("pm.group.noProject") : group.title}
				</h3>
				{group.noProject ? (
					<span className="min-w-0 truncate tr-text-metadata text-text-muted">{group.session}</span>
				) : null}
				<StateBadge state={group.state} />
			</header>
			<ul className="flex flex-col gap-8">
				{group.items.map((item) => (
					<li key={item.id}>
						<TodoCard item={item} mark={pending[item.id]} onResolve={onResolve} />
					</li>
				))}
			</ul>
		</section>
	);
}

function Empty({ testId, children }: { testId: string; children: ReactNode }) {
	return (
		<div
			data-testid={testId}
			className="flex flex-col items-center gap-8 py-24 text-center tr-text-ui text-text-muted"
		>
			{children}
		</div>
	);
}

function OpenList({
	list,
	filter,
	pending,
	actions,
}: {
	list: ScopedView;
	filter: Filter;
	pending: PendingMap;
	actions: TodosActions;
}) {
	const t = useT();
	if (list.groups.length === 0)
		return list.effective === "project" ? (
			<Empty testId="pm-empty-project">
				<p>{t("pm.empty.project")}</p>
				<Button variant="outline" size="m" onClick={() => actions.scope("all")}>
					{t("pm.empty.showAll")}
				</Button>
			</Empty>
		) : (
			<Empty testId="pm-empty">
				<p>{t("pm.empty.none")}</p>
			</Empty>
		);
	const groups = filterGroups(list.groups, filter);
	if (groups.length === 0)
		return (
			<Empty testId="pm-empty-filter">
				<p>{t("pm.empty.filter")}</p>
			</Empty>
		);
	return groups.map((group) => (
		<Group key={group.key} group={group} pending={pending} onResolve={actions.resolve} />
	));
}

function TodoList({
	shown,
	snapshot,
	view,
	pending,
	actions,
}: {
	shown: Extract<Shown, { kind: "ok" }>;
	snapshot: PollSnapshot;
	view: TodosViewState;
	pending: PendingMap;
	actions: TodosActions;
}) {
	const list = shown.view;
	return (
		<>
			<Toolbar list={list} filter={view.filter} actions={actions} />
			{shown.daemon.alive ? null : (
				<DaemonBanner ageMs={heartbeatAge(shown, snapshot.answeredAt)} />
			)}
			<div aria-busy={snapshot.busy} className="flex flex-col gap-16 p-16">
				<OpenList list={list} filter={view.filter} pending={pending} actions={actions} />
				{list.resolved.length > 0 ? (
					<ResolvedSection
						rows={list.resolved}
						open={view.resolvedOpen}
						now={snapshot.answeredAt}
						pending={pending}
						onToggle={actions.resolvedOpen}
						onResolve={actions.resolve}
					/>
				) : null}
			</div>
		</>
	);
}

/** The whole panel for a given poll snapshot: every state is a function of the props. */
export function TodosView({ versionOk, snapshot, view, pending, actions }: TodosViewProps) {
	const t = useT();
	const { shown, problem } = snapshot;
	let body: ReactNode;
	if (!versionOk || problem === "updateHost")
		body = <Notice testId="pm-update-host">{t("pm.empty.updateHost")}</Notice>;
	else if (problem === "disabled")
		body = <Notice testId="pm-disabled">{t("pm.empty.disabled")}</Notice>;
	else if (shown === null)
		body =
			problem === "failed" ? (
				<Failed onRetry={actions.retry} />
			) : (
				<LoadingRegion testId="pm-loading" className="p-16" label={t("pm.loading")} />
			);
	else
		body = (
			<>
				{problem === "failed" ? <FailedBar onRetry={actions.retry} /> : null}
				{shown.kind === "ok" ? (
					<TodoList
						shown={shown}
						snapshot={snapshot}
						view={view}
						pending={pending}
						actions={actions}
					/>
				) : (
					<FileState shown={shown} />
				)}
			</>
		);
	return (
		<div
			data-testid="pm-todos"
			className="flex h-full min-h-0 flex-col overflow-y-auto bg-container-content-bg"
		>
			{body}
		</div>
	);
}
