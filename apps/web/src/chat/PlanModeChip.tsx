import { RiRoadMapLine as PlanModeOff, RiRoadMapFill as PlanModeOn } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useState } from "react";

/** The visually hidden live region that announces plan mode turning on or off, empty until it changes. */
export function PlanModeStatus({ on, testId }: { on: boolean; testId: string }) {
	const t = useT();
	const [shown, setShown] = useState(on);
	const [changed, setChanged] = useState(false);
	if (shown !== on) {
		setShown(on);
		setChanged(true);
	}
	return (
		<span role="status" aria-live="polite" className="sr-only" data-testid={testId}>
			{changed ? t(on ? "chat.composer.planModeOn" : "chat.composer.planModeOff") : null}
		</span>
	);
}

export function PlanModeChip({
	on,
	onToggle,
	testId,
	shortcut = true,
	announce = true,
	className,
}: {
	on: boolean;
	onToggle: () => void;
	testId: string;
	shortcut?: boolean;
	/** Off when the caller keeps one `PlanModeStatus` mounted while the chip moves between places. */
	announce?: boolean;
	className?: string;
}) {
	const t = useT();
	return (
		<>
			<Button
				variant={on ? "soft-primary" : "ghost"}
				size="m"
				iconLeft={on ? PlanModeOn : PlanModeOff}
				data-testid={testId}
				data-active={on}
				aria-pressed={on}
				tooltip={t(
					shortcut ? "chat.composer.planModeTooltip" : "chat.composer.planModeTooltipPlain",
				)}
				onClick={onToggle}
				className={cn("shrink-0", className)}
			>
				{t("chat.composer.planMode")}
			</Button>
			{announce ? <PlanModeStatus on={on} testId={`${testId}-status`} /> : null}
		</>
	);
}
