import { useT } from "@thinkrail/locales/react";

export function UnsavedFilesNote({ count, kept = false }: { count: number; kept?: boolean }) {
	const t = useT();
	if (count === 0) return null;
	return (
		<span
			data-testid="unsaved-files-note"
			className={kept ? "mt-8 block text-text-muted" : "mt-8 block text-feedback-error"}
		>
			{t(kept ? "panels.unsavedFiles.keptNote" : "panels.unsavedFiles.note", { count })}
		</span>
	);
}
