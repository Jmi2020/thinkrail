import { defineServerExtension } from "@thinkrail/extension-api/server";
import { PM_API_VERSION } from "../api.ts";
import { pmQueries } from "./queries.ts";

export default defineServerExtension({
	name: "pm",
	title: "Your to-dos",
	description:
		"Questions and to-dos your Claude Code sessions lodged for you with PM, per project, with Answer and Done buttons.",
	extensions: [],
	apiVersion: PM_API_VERSION,
	queries: pmQueries,
});
