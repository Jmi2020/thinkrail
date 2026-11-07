import { RiAlertLine as TriangleAlert } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";

export function FileConflictBanner({
	deleted,
	onReload,
	onDiscard,
	onOverwrite,
}: {
	deleted: boolean;
	onReload: () => void;
	onDiscard: () => void;
	onOverwrite: () => void;
}) {
	const t = useT();
	return (
		<div
			data-testid="file-conflict-banner"
			role="alert"
			className="flex shrink-0 items-center gap-8 border-feedback-warning-muted border-b bg-container-elevated-bg px-12 py-8"
		>
			<TriangleAlert className="size-14 shrink-0 text-feedback-warning" aria-hidden />
			<span className="min-w-0 flex-1 tr-text-ui text-text-default">
				{deleted ? t("panels.fileConflict.deleted") : t("panels.fileConflict.message")}
			</span>
			{deleted ? (
				<Button
					variant="outline"
					size="m"
					data-testid="file-conflict-discard"
					onClick={onDiscard}
					className="shrink-0"
				>
					{t("panels.fileConflict.discard")}
				</Button>
			) : (
				<Button
					variant="outline"
					size="m"
					data-testid="file-conflict-reload"
					onClick={onReload}
					className="shrink-0"
				>
					{t("panels.fileConflict.reload")}
				</Button>
			)}
			<Button
				variant="outline"
				size="m"
				data-testid="file-conflict-overwrite"
				onClick={onOverwrite}
				className="shrink-0"
			>
				{t("panels.fileConflict.overwrite")}
			</Button>
		</div>
	);
}
