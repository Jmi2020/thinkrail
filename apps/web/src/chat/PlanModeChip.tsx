import { RiRoadMapLine as PlanModeOff, RiRoadMapFill as PlanModeOn } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";

export function PlanModeChip({
	on,
	onToggle,
	testId,
}: {
	on: boolean;
	onToggle: () => void;
	testId: string;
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
				tooltip={t("chat.composer.planModeTooltip")}
				onClick={onToggle}
				className="shrink-0"
			>
				{t("chat.composer.planMode")}
			</Button>
			<span role="status" aria-live="polite" className="sr-only" data-testid={`${testId}-status`}>
				{on ? t("chat.composer.planModeOn") : t("chat.composer.planModeOff")}
			</span>
		</>
	);
}
