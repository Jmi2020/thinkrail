---
id: module-ext-plan-mode
type: module-design
status: active
title: Plan mode extension
parent: module-thinkrail-extensions
depends-on: [module-ui, module-extension-api, module-resource-renderers, module-locales]
references: [submodule-server-agent-plan-mode, submodule-server-agent, submodule-web-chat]
---

## Responsibility

The `exit_plan_mode` tool a chat in plan mode finishes with, and its card. Plan mode itself — the per-chat
flag, the read-only gate, the tool's activation and what an approval does — is the host's
([[submodule-server-agent-plan-mode]]); this extension supplies what the agent calls and what the person
answers. There is no pi package: the tool exists only for ThinkRail's host.

## Boundary

- `@thinkrail/ext-plan-mode/server` default-exports a session-only descriptor:
  - `extensions: []`;
  - `sessionExtensions: (session) => [factory]` registering `exit_plan_mode { plan }` (`plan`: the complete
    plan in markdown), `executionMode: "sequential"`, `exposure: "model-only"`, with ThinkRail's
    description and prompt guidelines. Its `message_end` hook keeps only the first `exit_plan_mode` call of
    an assistant message (other tool calls in that message are discarded, so a deferred plan really ends
    the turn) and announces each executable call with `session.expectToolResponse`; `execute` awaits
    `session.awaitToolResponse`;
  - `interactiveTools: { exit_plan_mode: { describeResponse } }` — a late response (after a host restart)
    reads exactly like a live one.
  It imports only `extension-api/server`, `typebox` and pi types; never host internals.
- **Response** (`{ approved: boolean; feedback?: string }`, validated by the tool; anything else fails
  the call). The result's `details` is the response as received, which the host's mailbox requires to
  persist it.
  - Approve: "plan mode is now off — record the plan as todos (`todo_write`) and implement it", plus the
    person's notes. The host has already switched plan mode off when it accepted the response, so the run
    continues and builds in the same turn.
  - Keep planning: plan mode stays on; the feedback (or, without one, a prompt to ask what should change)
    goes back to the agent, which revises and calls `exit_plan_mode` again.
  - `deferred` (the person replied in the composer): the pending marker `{ kind: "ack" }` with
    `terminate: true`; their reply arrives as the next user message. `abandoned` (Stop) ends the turn with
    a cancelled result.
- `@thinkrail/ext-plan-mode/web` default-exports a `defineWebExtension` descriptor registering
  `ExitPlanModeCard` for `exit_plan_mode` with `{ chrome: "bare", interactive: true }`. The card renders
  the plan through the host's Markdown (`useOptionalResourceHost`), an optional feedback field and
  **Approve & build** / **Keep planning** while `interaction.state.accepting`; afterwards a receipt of the
  decision (from the live result's `details` or the late `interaction.state.response`). Without
  `interaction` (a subagent transcript) it is the plan, read-only. Strings live under `planMode.*`.

## Switched off

Settings → Extensions can switch the extension off like any other. Plan mode keeps gating; the host
withholds `exit_plan_mode`, and the gate's rule and block reason then ask the agent to present the plan in
its reply, which the person builds by switching plan mode off. The web renderer stays registered, so
transcripts that already hold the card keep rendering it.
