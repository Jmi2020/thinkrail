import { RiArrowDownSLine, RiArrowRightSLine } from "@remixicon/react";
import { localeOf, useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { useId } from "react";
import type { ResolvedRow } from "../api";
import { CommandBlock } from "./CommandBlock";
import { STATUS_LABEL } from "./copy";
import { deliveryLine, formatTime } from "./model";
import { isResolving, type PendingMap } from "./pending";
import { type OnResolve, PendingLine } from "./TodoCard";

function DeliveryText({ row, now }: { row: ResolvedRow; now: number | null }) {
	const t = useT();
	const line = deliveryLine(row);
	if (line === null) return null;
	switch (line.kind) {
		case "delivered": {
			const time = formatTime(localeOf(t), line.at, now);
			return (
				<p data-testid="pm-delivery" className="tr-text-metadata text-feedback-success">
					{line.to === null
						? t("pm.resolved.delivered", { time })
						: t("pm.resolved.deliveredTo", { to: line.to, time })}
				</p>
			);
		}
		case "pending":
			return (
				<p data-testid="pm-delivery" className="tr-text-metadata text-text-muted">
					{t("pm.resolved.pending")}
				</p>
			);
		case "sessionEnded":
			return (
				<div data-testid="pm-delivery" className="flex flex-col gap-4">
					<p className="tr-text-metadata text-feedback-warning">{t("pm.resolved.sessionEnded")}</p>
					{line.command === null ? null : (
						<CommandBlock text={line.command} label={t("pm.resolved.resume")} />
					)}
				</div>
			);
	}
}

function ResolvedItem({
	row,
	now,
	pending,
	onResolve,
}: {
	row: ResolvedRow;
	now: number | null;
	pending: PendingMap;
	onResolve: OnResolve;
}) {
	const t = useT();
	const mark = pending[row.id];
	const status = row.status === "open" ? null : t(STATUS_LABEL[row.status]);
	const answer = row.resolution?.answer;
	const note = row.resolution?.note;
	return (
		<li
			data-testid="pm-resolved-row"
			className="flex min-w-0 flex-col gap-4 border-border-default border-b py-8 last:border-b-0"
		>
			<div className="flex min-w-0 items-start gap-8">
				<div className="flex min-w-0 flex-1 flex-col gap-2">
					<span className="break-words tr-text-ui text-text-default">{row.title}</span>
					<span className="tr-text-metadata text-text-muted">
						{status === null ? row.groupTitle : `${status} · ${row.groupTitle}`}
					</span>
				</div>
				<Button
					variant="outline"
					size="s"
					disabled={isResolving(mark)}
					onClick={() => onResolve(row, "reopen", {})}
				>
					{t("pm.resolved.reopen")}
				</Button>
			</div>
			{answer !== undefined ? (
				<p className="whitespace-pre-wrap break-words tr-text-ui text-text-default">
					{t("pm.resolved.answer", { answer })}
				</p>
			) : null}
			{note !== undefined ? (
				<p className="whitespace-pre-wrap break-words tr-text-ui text-text-muted">
					{t("pm.resolved.note", { note })}
				</p>
			) : null}
			<DeliveryText row={row} now={now} />
			<PendingLine mark={mark} resolving={t("pm.resolved.reopening")} />
		</li>
	);
}

/** The collapsed "Resolved · n" section: the 50 most recently resolved items, each with Reopen. */
export function ResolvedSection({
	rows,
	open,
	now,
	pending,
	onToggle,
	onResolve,
}: {
	rows: readonly ResolvedRow[];
	open: boolean;
	now: number | null;
	pending: PendingMap;
	onToggle: (open: boolean) => void;
	onResolve: OnResolve;
}) {
	const t = useT();
	const listId = useId();
	return (
		<section data-testid="pm-resolved" className="flex flex-col gap-4">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={listId}
				onClick={() => onToggle(!open)}
				className="flex items-center gap-4 self-start rounded-sm tr-text-emphasis text-text-muted hover:text-text-default focus-visible:focus-ring"
			>
				{open ? (
					<RiArrowDownSLine aria-hidden className="size-16" />
				) : (
					<RiArrowRightSLine aria-hidden className="size-16" />
				)}
				{t("pm.resolved.title", { count: rows.length })}
			</button>
			{open ? (
				<ul id={listId} className="flex flex-col">
					{rows.map((row) => (
						<ResolvedItem
							key={row.id}
							row={row}
							now={now}
							pending={pending}
							onResolve={onResolve}
						/>
					))}
				</ul>
			) : null}
		</section>
	);
}
