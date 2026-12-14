import { RiQuestionnaireLine } from "@remixicon/react";
import { defineWebExtension } from "@thinkrail/extension-api/web";
import { BADGE } from "../api";
import { OPEN_TODOS, OPEN_TODOS_COMMAND } from "./keys";

export default defineWebExtension({
	name: "pm",
	title: "pm.panel.title",
	panels: {
		todos: {
			title: "pm.panel.title",
			keywords: "pm.panel.keywords",
			icon: RiQuestionnaireLine,
			scopes: ["project"],
			rail: { command: OPEN_TODOS },
			badge: { query: BADGE, label: "pm.panel.badge" },
			load: () => import("./TodosPanel"),
		},
	},
	commands: [OPEN_TODOS_COMMAND],
});
