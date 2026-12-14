import type { PanelProps } from "@thinkrail/extension-api/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Item, ResolveAction } from "../api";
import { hostServesThisVersion, resolveTodo } from "./load";
import { afterResolve, nextExpiry, type PendingMap, settlePending } from "./pending";
import { INITIAL_SNAPSHOT, type Poller, type PollSnapshot, startPoller } from "./poller";
import type { ResolveText } from "./TodoCard";
import { type TodosActions, TodosView } from "./TodosView";
import { chooseScope, readViewState, type TodosViewState } from "./viewState";

/**
 * "Your to-dos": PM's open questions and to-dos for this project (every session in the PM project), polled
 * every 2 s while the page is visible. Scope, filter and the Resolved section's state are kept per tab.
 */
export default function TodosPanel({ host }: PanelProps) {
	const versionOk = hostServesThisVersion(host);
	const [view, setView] = useState<TodosViewState>(() => readViewState(host.viewState));
	const [snapshot, setSnapshot] = useState<PollSnapshot>(INITIAL_SNAPSHOT);
	const [pending, setPending] = useState<PendingMap>({});
	const poller = useRef<Poller | null>(null);
	const projectId = host.scope.projectId;

	const lastStamp = useRef<string | null>(null);
	const onChange = useEffectEvent((next: PollSnapshot) => {
		setSnapshot(next);
		const shown = next.shown?.kind === "ok" ? next.shown : null;
		setPending((marks) => settlePending(marks, shown?.view ?? null, Date.now()));
		// The list changed (a click reached PM, or new to-dos came): the rail badge asks again too, since a
		// click's own refresh may come before PM's daemon has read the click file.
		if (shown === null) return;
		if (lastStamp.current !== null && shown.stamp !== lastStamp.current) host.refreshBadge?.();
		lastStamp.current = shown.stamp;
	});
	const initialMode = useEffectEvent(() => view.mode);
	useEffect(() => {
		if (!versionOk) return;
		const started = startPoller({
			query: (method, params, signal) => host.query(method, params, signal),
			params: { projectId, mode: initialMode() },
			onChange: (next) => onChange(next),
		});
		poller.current = started;
		return () => {
			started.stop();
			poller.current = null;
		};
	}, [host, projectId, versionOk]);
	useEffect(() => {
		poller.current?.setParams({ projectId, mode: view.mode });
	}, [projectId, view.mode]);

	useEffect(() => {
		const expiry = nextExpiry(pending);
		if (expiry === null) return;
		const timer = setTimeout(
			() => setPending((marks) => settlePending(marks, null, Date.now())),
			Math.max(0, expiry - Date.now()),
		);
		return () => clearTimeout(timer);
	}, [pending]);

	const update = (next: Partial<TodosViewState>) => {
		const merged = { ...view, ...next };
		setView(merged);
		host.saveViewState?.(merged);
	};

	const resolve = (item: Item, action: ResolveAction, text: ResolveText) => {
		setPending((marks) => ({
			...marks,
			[item.id]: { action, at: Date.now(), phase: "sending", message: null },
		}));
		void resolveTodo(host, { todoId: item.id, action, ...text }).then((outcome) => {
			setPending((marks) => afterResolve(marks, item.id, outcome));
			if (outcome.kind !== "ok") return;
			host.refreshBadge?.();
			poller.current?.refresh();
		});
	};

	const shown = snapshot.shown;
	const actions: TodosActions = {
		scope: (pick) =>
			update({ mode: chooseScope(pick, shown?.kind === "ok" ? shown.view.inPmProject : null) }),
		filter: (filter) => update({ filter }),
		resolvedOpen: (resolvedOpen) => update({ resolvedOpen }),
		retry: () => poller.current?.retry(),
		resolve,
	};

	return (
		<TodosView
			versionOk={versionOk}
			snapshot={snapshot}
			view={view}
			pending={pending}
			actions={actions}
		/>
	);
}
