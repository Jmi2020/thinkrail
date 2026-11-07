import {
	RiCheckLine as Approved,
	RiArrowGoBackLine as KeptPlanning,
	RiRoadMapLine as PlanGlyph,
} from "@remixicon/react";
import type { ToolRenderProps } from "@thinkrail/extension-api/web";
import { useT } from "@thinkrail/locales/react";
import { useOptionalResourceHost } from "@thinkrail/resource-renderers";
import { AttentionLine } from "@thinkrail/ui/attention-line";
import { Button } from "@thinkrail/ui/button";
import { Textarea } from "@thinkrail/ui/textarea";
import { cn } from "@thinkrail/ui/utils";
import { useState } from "react";
import { type PlanDecision, readPlanDecision } from "./decision";

function PlanMarkdown({ text }: { text: string }) {
	const Markdown = useOptionalResourceHost()?.markdown;
	if (Markdown) return <Markdown text={text} />;
	return <pre className="whitespace-pre-wrap tr-text-ui text-text-default">{text}</pre>;
}

function Receipt({ decision }: { decision: PlanDecision }) {
	const t = useT();
	const Icon = decision.approved ? Approved : KeptPlanning;
	return (
		<div
			data-testid="exit-plan-mode-receipt"
			className="flex flex-col gap-4 border-border-default border-t px-12 py-8"
		>
			<span className="flex items-center gap-4 text-text-default tr-text-action">
				<Icon aria-hidden="true" className="size-14 shrink-0" />
				{decision.approved ? t("planMode.card.approved") : t("planMode.card.keptPlanning")}
			</span>
			{decision.feedback ? (
				<span className="whitespace-pre-wrap text-text-muted tr-text-ui">{decision.feedback}</span>
			) : null}
		</div>
	);
}

export function ExitPlanModeCard({
	args,
	result,
	status,
	streaming,
	interaction,
}: ToolRenderProps) {
	const t = useT();
	const [feedback, setFeedback] = useState("");
	const [sent, setSent] = useState<"approve" | "keep" | null>(null);
	const plan = typeof args.plan === "string" ? args.plan : "";
	const decision = readPlanDecision(interaction?.state.response) ?? readPlanDecision(result);
	const superseded = interaction?.state.superseded ?? false;
	const closed = !decision && ((interaction?.state.ended ?? false) || status === "error");
	const canRespond =
		!!interaction && interaction.state.accepting && !decision && !superseded && !closed;

	const respond = (approved: boolean) => {
		if (!interaction || !canRespond || sent) return;
		const note = feedback.trim();
		setSent(approved ? "approve" : "keep");
		interaction.respond(note ? { approved, feedback: note } : { approved }).catch(() => {
			setSent(null);
		});
	};

	const tone = decision
		? decision.approved
			? "approved"
			: "kept"
		: canRespond
			? "active"
			: closed || superseded
				? "closed"
				: "idle";

	return (
		<div className="flex flex-col gap-4 motion-safe:animate-reveal">
			{canRespond && !sent ? <AttentionLine /> : null}
			<section
				data-testid="exit-plan-mode"
				data-tone={tone}
				aria-label={t("planMode.card.label")}
				className={cn(
					"overflow-hidden rounded-lg border bg-clip-padding bg-container-elevated-bg",
					canRespond ? "border-primary ring-2 ring-primary-soft" : "border-border-default",
				)}
			>
				<div className="flex items-center gap-4 border-border-default border-b px-12 py-8 text-text-default tr-text-action">
					<PlanGlyph aria-hidden="true" className="size-14 shrink-0" />
					{t("planMode.card.title")}
				</div>
				<div data-testid="exit-plan-mode-plan" className="px-12 py-8">
					{plan ? (
						<PlanMarkdown text={plan} />
					) : (
						<span className="text-text-muted tr-text-ui">
							{streaming ? t("planMode.card.composing") : t("planMode.card.empty")}
						</span>
					)}
				</div>
				{decision ? <Receipt decision={decision} /> : null}
				{!decision && (superseded || closed) ? (
					<div className="border-border-default border-t px-12 py-8 text-text-muted tr-text-ui">
						{superseded ? t("planMode.card.superseded") : t("planMode.card.closed")}
					</div>
				) : null}
				{canRespond ? (
					<div className="flex flex-col gap-8 border-border-default border-t px-12 py-8">
						<Textarea
							data-testid="exit-plan-mode-feedback"
							aria-label={t("planMode.card.feedbackLabel")}
							placeholder={t("planMode.card.feedbackPlaceholder")}
							value={feedback}
							disabled={sent !== null}
							rows={2}
							onChange={(event) => setFeedback(event.target.value)}
						/>
						<div className="flex flex-wrap items-center justify-end gap-8">
							<Button
								variant="outline"
								size="m"
								data-testid="exit-plan-mode-keep"
								disabled={sent !== null}
								loading={sent === "keep"}
								onClick={() => respond(false)}
							>
								{t("planMode.card.keepPlanning")}
							</Button>
							<Button
								variant="primary"
								size="m"
								data-testid="exit-plan-mode-approve"
								disabled={sent !== null}
								loading={sent === "approve"}
								onClick={() => respond(true)}
							>
								{t("planMode.card.approve")}
							</Button>
						</div>
					</div>
				) : null}
			</section>
		</div>
	);
}
