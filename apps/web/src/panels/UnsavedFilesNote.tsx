import { useT } from "@thinkrail/locales/react";

export function UnsavedFilesNote({ count }: { count: number }) {
	const t = useT();
	if (count === 0) return null;
	return (
		<span data-testid="unsaved-files-note" className="mt-8 block text-feedback-error">
			{t("panels.unsavedFiles.note", { count })}
		</span>
	);
}
