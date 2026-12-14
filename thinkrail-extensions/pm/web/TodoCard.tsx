import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { Textarea } from "@thinkrail/ui/textarea";
import { cn } from "@thinkrail/ui/utils";
import { useId, useState } from "react";
import type { Item, ResolveAction } from "../api";
import { CommandBlock } from "./CommandBlock";
import { CATEGORY_ICON, CATEGORY_LABEL } from "./copy";
import { cardType } from "./model";
import { isResolving, type Pending } from "./pending";

/** The free text a click sends along: the answer, or a note (blank is left out). */
export interface ResolveText {
	readonly answer?: string;
	readonly note?: string;
}

export type OnResolve = (item: Item, action: ResolveAction, text: ResolveText) => void;

function noteOf(text: string): ResolveText {
	return text.trim() === "" ? {} : { note: text };
}

/** "Resolving…", or why the last click didn't reach PM. */
export function PendingLine({ mark, resolving }: { mark: Pending | undefined; resolving: string }) {
	const t = useT();
	if (!mark) return null;
	if (mark.phase === "failed")
		return (
			<p role="alert" className="tr-text-metadata text-feedback-error">
				{mark.message ?? t("pm.card.sendFailed")}
			</p>
		);
	return (
		<p role="status" className="tr-text-metadata text-text-muted">
			{resolving}
		</p>
	);
}

/** A labelled text box: the answer, or a note for the session. */
function TextBox({
	label,
	placeholder,
	value,
	disabled,
	onChange,
}: {
	label: string;
	placeholder: string;
	value: string;
	disabled: boolean;
	onChange: (value: string) => void;
}) {
	const id = useId();
	return (
		<div className="flex flex-col gap-4">
			<label htmlFor={id} className="tr-text-metadata text-text-muted">
				{label}
			</label>
			<Textarea
				id={id}
				rows={2}
				value={value}
				disabled={disabled}
				placeholder={placeholder}
				onChange={(event) => onChange(event.target.value)}
			/>
		</div>
	);
}

function QuestionControls({
	item,
	busy,
	onResolve,
}: {
	item: Item;
	busy: boolean;
	onResolve: OnResolve;
}) {
	const t = useT();
	const [answer, setAnswer] = useState("");
	const assumed = item.assumed;
	return (
		<>
			{item.options.length > 0 || assumed !== undefined ? (
				<fieldset aria-label={t("pm.card.options")} className="flex flex-wrap gap-4">
					{item.options.map((option, index) => (
						<Button
							key={`${index}:${option}`}
							variant="outline"
							size="m"
							disabled={busy}
							onClick={() => onResolve(item, "answer", { answer: option })}
						>
							{option}
						</Button>
					))}
					{assumed !== undefined ? (
						<Button
							variant="soft-primary"
							size="m"
							disabled={busy}
							onClick={() => onResolve(item, "answer", { answer: assumed })}
						>
							{t("pm.card.goWith", { assumed })}
						</Button>
					) : null}
				</fieldset>
			) : null}
			<TextBox
				label={t("pm.card.answer")}
				placeholder={t("pm.card.answerPlaceholder")}
				value={answer}
				disabled={busy}
				onChange={setAnswer}
			/>
			<div className="flex flex-wrap items-center gap-4">
				<Button
					variant="primary"
					size="m"
					disabled={busy || answer.trim() === ""}
					onClick={() => onResolve(item, "answer", { answer })}
				>
					{t("pm.card.sendAnswer")}
				</Button>
				<Button
					variant="ghost"
					size="m"
					disabled={busy}
					onClick={() => onResolve(item, "done", noteOf(answer))}
				>
					{t("common.done")}
				</Button>
				<Button
					variant="ghost"
					size="m"
					disabled={busy}
					onClick={() => onResolve(item, "dismiss", noteOf(answer))}
				>
					{t("common.dismiss")}
				</Button>
			</div>
		</>
	);
}

function NoteControls({
	item,
	busy,
	onResolve,
}: {
	item: Item;
	busy: boolean;
	onResolve: OnResolve;
}) {
	const t = useT();
	const [note, setNote] = useState("");
	return (
		<>
			<TextBox
				label={t("pm.card.note")}
				placeholder={t("pm.card.notePlaceholder")}
				value={note}
				disabled={busy}
				onChange={setNote}
			/>
			<div className="flex flex-wrap items-center gap-4">
				<Button
					variant="primary"
					size="m"
					disabled={busy}
					onClick={() => onResolve(item, "done", noteOf(note))}
				>
					{item.kind === "info" ? t("pm.card.acknowledge") : t("common.done")}
				</Button>
				<Button
					variant="ghost"
					size="m"
					disabled={busy}
					onClick={() => onResolve(item, "dismiss", noteOf(note))}
				>
					{t("common.dismiss")}
				</Button>
			</div>
		</>
	);
}

function PermissionControls({
	item,
	busy,
	onResolve,
}: {
	item: Item;
	busy: boolean;
	onResolve: OnResolve;
}) {
	const t = useT();
	return (
		<>
			<p className="tr-text-metadata text-text-muted">{t("pm.card.permissionHint")}</p>
			<div className="flex flex-wrap items-center gap-4">
				<Button
					variant="ghost"
					size="m"
					disabled={busy}
					onClick={() => onResolve(item, "dismiss", {})}
				>
					{t("common.dismiss")}
				</Button>
			</div>
		</>
	);
}

/** One open to-do: what it is, why, PM's notes, its command, and the controls its kind gets. */
export function TodoCard({
	item,
	mark,
	onResolve,
}: {
	item: Item;
	mark: Pending | undefined;
	onResolve: OnResolve;
}) {
	const t = useT();
	const titleId = useId();
	const type = cardType(item);
	const busy = isResolving(mark);
	const urgent = item.priority === "urgent";
	const Icon = CATEGORY_ICON[item.category];
	return (
		<article
			aria-labelledby={titleId}
			aria-busy={busy}
			data-testid="pm-card"
			data-card={type}
			className={cn(
				"flex min-w-0 flex-col gap-8 rounded-md border bg-container-content-bg p-12",
				urgent ? "border-feedback-error" : "border-border-default",
			)}
		>
			<div className="flex min-w-0 items-center gap-6">
				<Icon
					aria-hidden
					className={cn(
						"size-16 shrink-0",
						urgent
							? "text-feedback-error"
							: item.kind === "action"
								? "text-primary"
								: "text-text-muted",
					)}
				/>
				<span className="tr-text-metadata text-text-muted">{t(CATEGORY_LABEL[item.category])}</span>
				{urgent ? (
					<span className="inline-flex items-center rounded-full bg-feedback-error-subtle px-4 tr-text-label-pill text-feedback-error">
						{t("pm.card.urgent")}
					</span>
				) : item.priority === "low" ? (
					<span className="tr-text-metadata text-text-subtle">{t("pm.card.lowPriority")}</span>
				) : null}
				{item.askedCount > 1 ? (
					<span className="ml-auto tr-text-metadata text-text-subtle">
						{t("pm.card.askedCount", { count: item.askedCount })}
					</span>
				) : null}
			</div>
			<h4 id={titleId} className="break-words tr-text-emphasis text-text-default">
				{item.title}
			</h4>
			{item.why ? <p className="tr-text-ui text-text-muted">{item.why}</p> : null}
			{item.detail ? (
				<p className="whitespace-pre-wrap break-words tr-text-ui text-text-default">
					{item.detail}
				</p>
			) : null}
			{type === "question" && item.assumed !== undefined ? (
				<p className="tr-text-ui text-text-default">
					{t("pm.card.assuming", { assumed: item.assumed })}
				</p>
			) : null}
			{item.notes.length > 0 ? (
				<div className="flex flex-col gap-4 rounded-sm bg-control-bg px-8 py-6">
					<span className="tr-text-metadata text-text-muted">{t("pm.card.notes")}</span>
					<ul className="flex flex-col gap-4">
						{item.notes.map((note, index) => (
							<li
								key={`${index}:${note.at}`}
								className="whitespace-pre-wrap break-words tr-text-ui text-text-default"
							>
								{note.text}
							</li>
						))}
					</ul>
				</div>
			) : null}
			{item.command ? <CommandBlock text={item.command.text} runOn={item.command.runOn} /> : null}
			{type === "question" ? (
				<QuestionControls item={item} busy={busy} onResolve={onResolve} />
			) : type === "permission" ? (
				<PermissionControls item={item} busy={busy} onResolve={onResolve} />
			) : (
				<NoteControls item={item} busy={busy} onResolve={onResolve} />
			)}
			<PendingLine mark={mark} resolving={t("pm.card.resolving")} />
		</article>
	);
}
