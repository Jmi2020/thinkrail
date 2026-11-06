import { RiSaveLine as Save } from "@remixicon/react";
import type { ResourceMeta } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import {
	describeResource,
	PENDING_TEXT_META,
	RendererToggles,
	RendererView,
	type ResourceEditing,
	rendererImplementationKey,
	resourceContent,
	UnplacedReviewStrip,
	useRendererSelection,
} from "@thinkrail/resource-renderers";
import { Button } from "@thinkrail/ui/button";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { Toolbar } from "@thinkrail/ui/toolbar";
import { Suspense, useMemo } from "react";
import { isPhoneViewport } from "../lib";
import type { FileTab } from "../store";
import { selectWorkspaceById, useAppStore } from "../store";
import { getTransport, supportsFileWrite } from "../transport";
import { FileConflictBanner } from "./FileConflictBanner";
import { OpenInBrowserButton, useOpensInBrowser } from "./OpenInBrowserButton";
import { resourceBytesUrl, useResetViewStateOnImplementationChange } from "./resourcePane";
import { reviewFlagFor } from "./reviewModel";
import { SendReviewButton } from "./SendReviewButton";
import { saveFileTab } from "./saveFileTab";
import { useLiveTabContent } from "./useLiveTabContent";
import { useFileReview } from "./useReviewCommenting";

const loading = <LoadingRegion rows={12} className="h-full p-12" testId="file-pane-loading" />;

const LFS_POINTER_MIME = "application/vnd.git-lfs";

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
	const setTabRenderer = useAppStore((state) => state.setTabRenderer);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const review = useFileReview(tab.workspaceId, tab.path, "inline");
	const reviewable = useAppStore(
		(state) => selectWorkspaceById(state, tab.workspaceId)?.kind !== "chat",
	);
	const reviewComments = useAppStore(
		(state) => state.reviewsByWorkspace[tab.workspaceId]?.comments,
	);
	const fileHasDraft = useMemo(
		() => reviewFlagFor(reviewComments, tab.path) === "draft",
		[reviewComments, tab.path],
	);

	const { reload } = useLiveTabContent(tab, {
		read: () =>
			getTransport().request("fs.readFile", { workspaceId: tab.workspaceId, path: tab.path }),
		applyFresh: ({ content, meta }, tick) =>
			useAppStore.getState().updateFileTabContent(tab.workspaceId, tab.id, content, meta, tick),
		keepCurrent: (tick) =>
			useAppStore
				.getState()
				.updateFileTabContent(tab.workspaceId, tab.id, tab.content, tab.meta, tick),
	});

	const resource = useMemo(
		() => describeResource(tab.workspaceId, tab.path, tab.meta ?? PENDING_TEXT_META),
		[tab.workspaceId, tab.path, tab.meta],
	);
	const { mobile, candidates, renderer, implementationKey, placedThreadIds, onPlacedThreadIds } =
		useRendererSelection(resource, "view", tab.rendererId);
	useResetViewStateOnImplementationChange(tab.workspaceId, tab.id, implementationKey);
	const content = resourceContent(tab.content, tab.meta, () =>
		resourceBytesUrl(tab.workspaceId, tab.path),
	);
	const reviews = reviewable ? [review.worktree] : [];
	const editable = !mobile && supportsFileWrite(protocolVersion) && isWritableText(tab.meta);
	const editing: ResourceEditing | undefined = editable
		? {
				...(tab.edit ? { draft: tab.edit.draft } : {}),
				onDraft: (draft) => {
					const conflicted = currentEdit(tab)?.conflict !== undefined;
					useAppStore.getState().setFileTabDraft(tab.workspaceId, tab.id, draft);
					if (draft === null && conflicted) reload();
				},
				onSave: () => void saveFileTab(tab.workspaceId, tab.id),
			}
		: undefined;
	const reloadFromDisk = () => {
		useAppStore.getState().setFileTabDraft(tab.workspaceId, tab.id, null);
		reload();
	};
	const overwrite = () => {
		const conflict = currentEdit(tab)?.conflict;
		if (conflict) void saveFileTab(tab.workspaceId, tab.id, conflict.diskHash);
	};
	const opensInBrowser = useOpensInBrowser(tab.path);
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
		<div data-file-pane className="flex h-full min-h-0 flex-col">
			{showToolbar ? (
				<Toolbar
					data-testid="resource-view-toggle"
					aria-label={t("panels.filePane.resourceView")}
					className="flex h-32 shrink-0 items-center justify-end gap-4 border-border-default border-b bg-container-header-bg px-12"
				>
					<OpenInBrowserButton workspaceId={tab.workspaceId} path={tab.path} />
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
					<SendReviewButton workspaceId={tab.workspaceId} path={tab.path} />
					<RendererToggles
						candidates={candidates}
						renderer={renderer}
						onRendererId={(rendererId) => setTabRenderer(tab.workspaceId, tab.id, rendererId)}
					/>
				</Toolbar>
			) : null}
			{tab.edit?.conflict ? (
				<FileConflictBanner onReload={reloadFromDisk} onOverwrite={overwrite} />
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
