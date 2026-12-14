import { RiCheckLine, RiFileCopyLine } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import { useState } from "react";

/** A shell command in a box with a copy button; "Run on <machine>" when it must run elsewhere. */
export function CommandBlock({
	text,
	runOn,
	label,
}: {
	text: string;
	runOn?: string | undefined;
	label?: string | undefined;
}) {
	const t = useT();
	const [copy, setCopy] = useState<"copied" | "failed" | null>(null);
	const onCopy = () => {
		if (typeof navigator === "undefined" || !navigator.clipboard) {
			setCopy("failed");
			return;
		}
		navigator.clipboard.writeText(text).then(
			() => setCopy("copied"),
			() => setCopy("failed"),
		);
	};
	return (
		<div
			data-testid="pm-command"
			className="flex min-w-0 flex-col rounded-sm border border-border-default"
		>
			<div className="flex min-w-0 items-center gap-8 border-border-default border-b px-8 py-2">
				<span className="tr-text-metadata text-text-muted">{label ?? t("pm.card.command")}</span>
				{runOn ? (
					<span className="min-w-0 truncate tr-text-metadata text-text-subtle">
						{t("pm.card.runOn", { machine: runOn })}
					</span>
				) : null}
				<IconButton
					icon={copy === "copied" ? RiCheckLine : RiFileCopyLine}
					size="s"
					className="ml-auto"
					label={t("pm.card.copyCommand")}
					onClick={onCopy}
				/>
			</div>
			<pre className="whitespace-pre-wrap break-all px-8 py-4 tr-code-text-small text-text-default">
				{text}
			</pre>
			<span
				role="status"
				className={copy === "failed" ? "px-8 pb-4 tr-text-metadata text-feedback-error" : "sr-only"}
			>
				{copy === "failed"
					? t("pm.card.copyFailed")
					: copy === "copied"
						? t("common.copied")
						: null}
			</span>
		</div>
	);
}
