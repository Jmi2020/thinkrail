import { RiRoadMapLine as PlanModeOff, RiRoadMapFill as PlanModeOn } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { useState } from "react";

export function PlanModeChip({
	on,
	onToggle,
	testId,
	shortcut = true,
}: {
	on: boolean;
	onToggle: () => void;
	testId: string;
	shortcut?: boolean;
}) {
	const t = useT();
	const [shown, setShown] = useState(on);
	const [changed, setChanged] = useState(false);
	if (shown !== on) {
		setShown(on);
		setChanged(true);
	}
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
				className="shrink-0"
			>
				{t("chat.composer.planMode")}
			</Button>
			<span role="status" aria-live="polite" className="sr-only" data-testid={`${testId}-status`}>
				{changed ? t(on ? "chat.composer.planModeOn" : "chat.composer.planModeOff") : null}
			</span>
		</>
	);
}
