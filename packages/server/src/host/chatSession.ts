import type { Workspace } from "@thinkrail/contracts";
import { type CreateSessionResult, createSession } from "../agent";
import { ensureWorkspaceScratchDir } from "../workspaces";
import { type NewChatModelRequest, noteNewChat, resolveNewChatModel } from "./newChatModel";

export interface ChatStartOptions {
	readonly pick?: boolean;
	readonly assertClaimed?: () => void;
}

/** The client's new-chat choice; `planMode` starts the chat read-only until a plan is approved. */
export type ChatStartRequest = NewChatModelRequest & { readonly planMode?: boolean };

export async function startChatSession(
	workspace: Workspace,
	requested: ChatStartRequest,
	{ pick = false, assertClaimed = () => {} }: ChatStartOptions = {},
): Promise<CreateSessionResult> {
	const defaults = await resolveNewChatModel(requested);
	assertClaimed();
	ensureWorkspaceScratchDir(workspace);
	let created: CreateSessionResult;
	try {
		created = await createSession({
			cwd: workspace.worktreePath,
			workspaceId: workspace.id,
			...(defaults.model ? { model: defaults.model } : {}),
			thinkingLevel: defaults.thinkingLevel,
			...(requested.planMode ? { planMode: true } : {}),
		});
	} catch (error) {
		assertClaimed();
		throw error;
	}
	assertClaimed();
	noteNewChat(pick ? requested : {}, defaults, created);
	return created;
}
