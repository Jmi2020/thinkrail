import { defineWebExtension } from "@thinkrail/extension-api/web";
import { ExitPlanModeCard } from "./ExitPlanModeCard";

export default defineWebExtension({
	name: "plan-mode",
	toolRenderers: {
		exit_plan_mode: {
			renderer: ExitPlanModeCard,
			options: { chrome: "bare", interactive: true },
		},
	},
});
