import { RiLockLine as Lock, RiSaveLine as Save } from "@remixicon/react";
import type { ResourceMeta } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import {
	editingSession,
	LFS_POINTER_MIME,
	RendererToggles,
	RendererView,
	type ResourceEditing,
	rendererImplementationKey,
	UnplacedReviewStrip,
	useRendererSelection,
} from "@thinkrail/resource-renderers";
import { Button } from "@thinkrail/ui/button";
import { hasPlatformModifier } from "@thinkrail/ui/keyboard";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { Toolbar } from "@thinkrail/ui/toolbar";
import { Suspense, useEffect, useEffectEvent, useMemo, useRef } from "react";
import { isPhoneViewport } from "../lib";
import type { FileTab } from "../store";
import { selectWorkspaceById, toast, useAppStore } from "../store";
import { supportsFileWrite } from "../transport";
import { editorPathsText, hasPathDrag } from "./dragPaths";
import { notifyRefusedPaths, pathDragContext, readTreeDrag } from "./dragPathsStore";
import { FileConflictBanner } from "./FileConflictBanner";
import { fileEditSessionKey } from "./fileEditSessions";
import { OpenInBrowserButton, useOpensInBrowser } from "./OpenInBrowserButton";
import { readFileTab } from "./openTabs";
import {
	fileTabContent,
	fileTabResource,
	useResetViewStateOnImplementationChange,
} from "./resourcePane";
import { reviewFlagFor } from "./reviewModel";
import { SendReviewButton } from "./SendReviewButton";
import { saveFileTab } from "./saveFileTab";
import { useLiveTabContent } from "./useLiveTabContent";
import { useFileReview } from "./useReviewCommenting";

const loading = <LoadingRegion rows={12} className="h-full p-12" testId="file-pane-loading" />;

function canWriteFiles(protocolVersion: number | null): boolean {
	return protocolVersion === null || supportsFileWrite(protocolVersion);
}

function isWritableText(meta: ResourceMeta | undefined): boolean {
	return meta?.text === true && meta.hash !== null && meta.mime !== LFS_POINTER_MIME;
}

function currentEdit(tab: FileTab): FileTab["edit"] {
	const current = useAppStore
		.getState()
		.tabsByWorkspace[tab.workspaceId]?.find((candidate) => candidate.id === tab.id);
	return current?.kind === "file" ? current.edit : undefined;
}

export function FilePane({ tab }: { tab: FileTab }) {
	const t = useT();
	const external = tab.external === true;
	const setTabRenderer = useAppStore((state) => state.setTabRenderer);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const review = useFileReview(tab.workspaceId, tab.path, "inline");
	const reviewable = useAppStore(
		(state) => !external && selectWorkspaceById(state, tab.workspaceId)?.kind !== "chat",
	);
	const reviewComments = useAppStore(
		(state) => state.reviewsByWorkspace[tab.workspaceId]?.comments,
	);
	const fileHasDraft = useMemo(
		() => !external && reviewFlagFor(reviewComments, tab.path) === "draft",
		[external, reviewComments, tab.path],
	);

	const sessionKey = fileEditSessionKey(tab.workspaceId, tab.id);
	const discardOnApply = useRef(false);
	const { reload } = useLiveTabContent(tab, {
		read: () => readFileTab(tab.workspaceId, tab),
		applyFresh: ({ content, meta }, tick) => {
			const store = useAppStore.getState();
			if (discardOnApply.current) {
				discardOnApply.current = false;
				store.setFileTabDirty(tab.workspaceId, tab.id, false);
				editingSession(sessionKey)?.revert(content);
			}
			store.updateFileTabContent(tab.workspaceId, tab.id, content, meta, tick);
		},
		keepCurrent: (tick) =>
			useAppStore
				.getState()
				.updateFileTabContent(tab.workspaceId, tab.id, tab.content, undefined, tick),
	});
	useEffect(() => {
		if (external) reload();
	}, [external, reload]);

	const resource = useMemo(
		() =>
			fileTabResource({
				workspaceId: tab.workspaceId,
				path: tab.path,
				...(tab.meta ? { meta: tab.meta } : {}),
				...(external ? { external: true } : {}),
			}),
		[external, tab.workspaceId, tab.path, tab.meta],
	);
	const { mobile, candidates, renderer, implementationKey, placedThreadIds, onPlacedThreadIds } =
		useRendererSelection(resource, "view", tab.rendererId);
	useResetViewStateOnImplementationChange(tab.workspaceId, tab.id, implementationKey);
	const content = fileTabContent(tab);
	const reviews = reviewable ? [review.worktree] : [];
	const editable =
		!external && !mobile && canWriteFiles(protocolVersion) && isWritableText(tab.meta);
	const editing: ResourceEditing | undefined = editable
		? {
				session: sessionKey,
				drop: {
					accepts: hasPathDrag,
					text: (dataTransfer) => {
						const items = readTreeDrag(dataTransfer);
						if (items.length === 0) return null;
						const context = pathDragContext();
						const { text, refused } = editorPathsText(
							items.map((item) => item.absPath),
							context.rootOf(tab.workspaceId),
							context.platform,
						);
						notifyRefusedPaths(refused);
						return text === "" ? null : text;
					},
				},
				dirty: tab.edit !== undefined,
				onDirtyChange: (dirty) => {
					const conflicted = currentEdit(tab)?.conflict !== undefined;
					useAppStore.getState().setFileTabDirty(tab.workspaceId, tab.id, dirty);
					if (!dirty && conflicted) void reload();
				},
				onSave: (text) => void saveFileTab(tab.workspaceId, tab.id, { text }),
			}
		: undefined;
	const reloadFromDisk = () => {
		discardOnApply.current = true;
		void reload().then((read) => {
			if (read) return;
			discardOnApply.current = false;
			toast.error(t("panels.fileConflict.reloadFailed", { name: tab.name }));
		});
	};
	const discard = () => useAppStore.getState().closeTab(tab.id, true, true, tab.workspaceId);
	const overwrite = () => {
		const conflict = currentEdit(tab)?.conflict;
		if (conflict) void saveFileTab(tab.workspaceId, tab.id, { expectHash: conflict.diskHash });
	};
	const paneRef = useRef<HTMLDivElement | null>(null);
	const saveFromPane = useEffectEvent((event: KeyboardEvent) => {
		if (
			!editable ||
			event.defaultPrevented ||
			event.code !== "KeyS" ||
			event.altKey ||
			event.shiftKey ||
			!hasPlatformModifier(event)
		) {
			return;
		}
		event.preventDefault();
		void saveFileTab(tab.workspaceId, tab.id);
	});
	useEffect(() => {
		const pane = paneRef.current;
		if (!pane) return;
		const onKeyDown = (event: KeyboardEvent) => saveFromPane(event);
		pane.addEventListener("keydown", onKeyDown);
		return () => pane.removeEventListener("keydown", onKeyDown);
	}, []);
	const opensInBrowser = useOpensInBrowser(tab.path) && !external;
	const showToolbar = candidates.length >= 2 || fileHasDraft || opensInBrowser || editable;
	const saveViewState = (state: unknown) => {
		const current = useAppStore
			.getState()
			.tabsByWorkspace[tab.workspaceId]?.find((candidate) => candidate.id === tab.id);
		if (
			current?.kind === "file" &&
			(current.rendererId === undefined || current.rendererId === renderer.id) &&
			rendererImplementationKey(renderer.id, isPhoneViewport()) === implementationKey
		) {
			useAppStore.getState().setTabViewState(tab.workspaceId, tab.id, state);
		}
	};

	return (
		<div ref={paneRef} data-file-pane className="flex h-full min-h-0 flex-col">
			{external ? (
				<div
					data-testid="external-file-note"
					title={tab.path}
					className="flex h-32 shrink-0 items-center gap-8 border-border-default border-b bg-container-header-bg px-12 tr-text-metadata text-text-muted"
				>
					<Lock aria-hidden className="size-14 shrink-0" />
					<span className="shrink-0">{t("panels.filePane.externalNote")}</span>
					<span className="min-w-0 truncate">{tab.path}</span>
				</div>
			) : null}
			{showToolbar ? (
				<Toolbar
					data-testid="resource-view-toggle"
					aria-label={t("panels.filePane.resourceView")}
					className="flex h-32 shrink-0 items-center justify-end gap-4 border-border-default border-b bg-container-header-bg px-12"
				>
					{external ? null : <OpenInBrowserButton workspaceId={tab.workspaceId} path={tab.path} />}
					{editable ? (
						<Button
							variant="outline"
							size="m"
							iconLeft={Save}
							data-testid="file-save"
							disabled={!tab.edit}
							onClick={() => void saveFileTab(tab.workspaceId, tab.id)}
							className="shrink-0"
						>
							{t("panels.filePane.save")}
						</Button>
					) : null}
					{external ? null : <SendReviewButton workspaceId={tab.workspaceId} path={tab.path} />}
					<RendererToggles
						candidates={candidates}
						renderer={renderer}
						onRendererId={(rendererId) => setTabRenderer(tab.workspaceId, tab.id, rendererId)}
					/>
				</Toolbar>
			) : null}
			{!external && tab.edit?.conflict ? (
				<FileConflictBanner
					deleted={tab.edit.conflict.diskHash === null}
					onReload={reloadFromDisk}
					onDiscard={discard}
					onOverwrite={overwrite}
				/>
			) : null}
			<UnplacedReviewStrip
				reviews={reviews}
				renderer={renderer}
				intent="view"
				candidates={candidates}
				{...(placedThreadIds ? { placedThreadIds } : {})}
				onSelectRenderer={(rendererId) => setTabRenderer(tab.workspaceId, tab.id, rendererId)}
			/>
			<div className="min-h-0 flex-1">
				<Suspense fallback={loading}>
					<RendererView
						key={implementationKey}
						focusHome
						renderer={renderer}
						mobile={mobile}
						resource={resource}
						content={content}
						{...(reviewable ? { review: review.worktree } : {})}
						onPlacedThreadIds={onPlacedThreadIds}
						viewState={tab.viewState}
						onViewState={saveViewState}
						{...(tab.reveal
							? {
									reveal: tab.reveal,
									onRevealHandled: (tick: number) =>
										useAppStore.getState().clearFileTabReveal(tab.workspaceId, tab.id, tick),
								}
							: {})}
						{...(editing ? { editing } : {})}
					/>
				</Suspense>
			</div>
		</div>
	);
}
