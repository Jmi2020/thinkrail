---
id: submodule-server-agent-plan-mode
type: submodule-design
status: active
title: agent/planMode — the read-only gate behind a chat's plan mode
parent: submodule-server-agent
references: [module-ext-plan-mode, module-contracts]
tags: [pi, public-surface-checked]
---

## Responsibility

The pure policy of plan mode: which tool calls a chat in plan mode may run, the system-prompt rule that
tells the agent so, and how the per-chat flag is read back from a transcript. The flag's owner — its
storage, the `session.setPlanMode` mutation, the `plan_mode_changed` event, `exit_plan_mode` activation
and approval — is the session manager ([[submodule-server-agent]]); the `exit_plan_mode` tool body and its
card are the plan-mode extension ([[module-ext-plan-mode]]).

## Boundary

- **Public surface (barrel):** `planModeGate`, `PlanModeGateOptions`, `PLAN_MODE_BLOCKED`,
  `PLAN_MODE_ENTRY`, `planModeOf`, `EXIT_PLAN_MODE_TOOL_NAME`, `approvesPlan`.
- **Internal:** `planModeAllows` and `isSafeCommand`, unit-tested in place.
- **Allowed deps:** `@earendil-works/pi-coding-agent` (types only). No sibling module, no host state: the
  gate asks its caller whether plan mode is on.
- **Forbidden:** `host`; storing the flag; importing an extension.

## Behavior

- **The gate is a pi extension factory** (`planModeGate({ isOn })`), composed by the session manager into
  every parent session and every delegated child. `isOn(ctx)` is read on each `tool_call`, so a toggle
  applies to the very next call, mid-run included. While on:
  - `tool_call` blocks every call `planModeAllows(toolName, input, readOnlyHint)` rejects (allowlisted calls never read the flag), with `PLAN_MODE_BLOCKED`
    ("Plan mode is on — read-only. Present your plan with exit_plan_mode.") as the reason, or a variant
    that asks for the plan in the reply when `exit_plan_mode` is not an active tool (a delegated child,
    the extension switched off, or plan mode switched on mid-run before the tool's deferred activation);
  - `before_agent_start` sets `systemPromptOptions.sections[PLAN_MODE_SECTION]` (the `pi-todos` pattern).
    Sections are per run, so a run started with plan mode off carries no section; a run whose plan is
    approved keeps the section until it settles, and the tool result tells the agent plan mode is off.
  While off, the gate allows everything except `exit_plan_mode`, which it blocks as "not in plan mode".
- **Allowlist** (`planModeAllows`): `read`, `grep`, `find`, `ls`; `spec_get`, `spec_graph`, `spec_grep`;
  every `todo_*` (drafting the plan as todos is fine); `ask_user_question`, `visualize`; `web_search`,
  `fetch_content`, `get_search_content`; `get_subagent_result`, `set_title`, `Agent` (children carry the
  same gate); `exit_plan_mode`; an `mcp__*` tool whose `annotations.readOnlyHint` is `true` (the MCP
  confirmation precedent in [[submodule-server-agent-mcp]]); `bash` and `background_command start` only
  when `isSafeCommand(command)` passes, plus `background_command list|output`. Everything else — `edit`,
  `write`, `request_review`, `background_command stop`, unannotated MCP tools, unknown extension tools — is
  blocked. Edit and write stay in the tool list: changing tools mid-run is deferred to `agent_settled`, and
  an approval arrives mid-run, so the gate is the only enforcement.
- **`isSafeCommand`** ports the SAFE/DESTRUCTIVE patterns of pi's example plan-mode extension and closes the
  holes a hard gate cannot keep: the command is split on `&&`, `||`, `;`, `|`, `&` and newlines outside
  quotes and **every** segment must start with an allowlisted read-only command and match no destructive
  pattern (so `ls && rm -rf x` and `cat a | tee b` fail); command and process substitution (`` ` ``,
  `$(`, `<(`, `>(`) and any output redirect other than to `/dev/null` or an fd duplicate (`2>&1`) are
  refused; `find -delete/-exec/-ok/-fprint`, `fd -x/-X`, `sed -i`, `sort -o`, `--output` and git
  subcommands that write refs or config are destructive. `curl`, `wget`, `awk`, interactive `top`/`htop`
  and `env` with arguments are not allowlisted (each can write or run arbitrary programs). Destructive
  patterns see quoted text too, so `rg "rm"` is refused — a false positive the `grep` tool covers. It is an
  allowlist of shapes, not a sandbox: a read-only command given an output-file operand (`uniq in out`) is
  not modeled.
- **Persistence.** The flag is a session custom entry `PLAN_MODE_ENTRY` (`"thinkrail-plan-mode"`,
  `{ on: boolean }`); `planModeOf(entries)` is the latest one on a branch, `false` when there is none, so
  every chat starts with plan mode off and pi's own transcript carries the flag across restarts.
- **Approval** (`approvesPlan(toolName, response)`): a response to an `exit_plan_mode` call whose
  `approved` is `true`. The session manager applies it where it accepts the response — before the live
  tool resumes, or before a late (post-restart) response starts its turn — so the gate is already open
  when the agent acts on the approval. The rest of the response belongs to the extension.

## Why the gate is core, not the extension's

`sessionExtensions(session)` services carry the interactive-tool mailbox, extension settings and workspace
files; they cannot read or set a chat's plan mode. Rather than widen the extension contract with a plan-mode
member, the gate stays in core: it must keep applying while the plan-mode extension is switched off (the
composer still offers plan mode), and delegated children — whose factories have no per-session services —
need it too. The host therefore knows one extension tool by name, `exit_plan_mode`, for its allowlist,
activation and approval, the way it knows `web_search` for the headless-search policy.
