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
- **`isSafeCommand`** gates `bash` and `background_command start`, default deny:
  - **Parse first.** A shell-word tokenizer (single and double quotes, backslash escapes) turns the
    command into argv per pipeline stage; anything it cannot parse confidently is refused. Refused
    metasyntax: `;`, `&`, `&&`, `||`, `|&`, newlines, backticks, any `$` outside single quotes (command,
    process and parameter substitution), `<(` / `>(`, every redirection (`>`, `>>`, `<`, `2>`, `&>`, heredocs),
    subshells `( )`, brace grouping or expansion `{ }`, and a word-initial `#`. Only plain `|` pipelines
    remain, and **every stage** must pass. Checks run on the parsed argv, so quoting or escaping an option
    (`sort '--output=x'`, `\rm`) changes nothing.
  - **Allowlisted command names only** (exact first word — no paths, no `VAR=x cmd` assignments), each with
    its own argv rule. Unrestricted readers: `cat head tail grep ls eza pwd echo printf wc diff stat du df
    which whereis type printenv uname whoami id cal uptime ps free jq`; bare `env`; `uniq` with at most one
    operand. Restricted commands deny unquoted globs (an expanded file name could become an option) and
    match options as the programs do: any `--name` that is a **prefix** of a denied long option counts as it
    (`--out` is `--output`), and short clusters are checked letter by letter (`-Hx`); option checks stop at
    `--`. `rg` denies `--pre`, `--hostname-bin`; `fd` denies `-x`/`-X`, `--exec`, `--exec-batch`; `sort`
    denies `-o`, `--output`, `--compress-program`; `date` denies `-s`, `--set` and any operand that is not
    a `+format`; `tree` `-o`; `file` `-C`/`--compile`; `bat` `--pager`; `find` denies the actions `-delete`,
    `-exec`, `-execdir`, `-ok`, `-okdir`, `-fprint`, `-fprint0`, `-fprintf`, `-fls`; `npm ls|list|view|info|
    outdated`, `yarn list|info|why`; `node`/`python`/`python3`/`bun` only `--version`.
  - **git:** no global options except `--no-pager`/`-P` (so `-c`, `-C`, `-p`/`--paginate`, `--exec-path`,
    `--git-dir`, `--work-tree`, `--config-env` and every pager/editor override are denied); the read
    subcommands `status log diff show blame grep shortlog describe rev-parse ls-files ls-tree cat-file
    merge-base` deny `--ext-diff`, `--textconv`, `--filters`, `--output`, `--open-files-in-pager`/`-O`,
    `--paginate`, `--upload-pack` (prefixes included); `branch` only in its listing forms, `remote` only
    bare, `-v` or `get-url <name>`, `config` only `--get*`/`--list` without write options. `ls-remote` and
    everything else is denied.
  - Dropped from pi's example as unsafe to gate by pattern: `sed` (its scripts can execute and write —
    `e`, `w`, `s///e`, `-i` in any spelling), `awk`, `curl`, `wget`, `less`/`more`, `top`/`htop`, `cd`.
    Reading is covered by `cat`/`head`/`tail`/`grep`/`rg` and the agent's own read tools. Denials are
    conservative: a safe command outside these shapes is refused, never guessed at.
- **Persistence.** The flag is a session custom entry `PLAN_MODE_ENTRY` (`"thinkrail-plan-mode"`,
  `{ on: boolean }`); `planModeOf(entries)` is the latest one on a branch, `false` when there is none, so
  every chat starts with plan mode off and pi's own transcript carries the flag across restarts.
- **Approval** (`approvesPlan(toolName, response)`): a response to an `exit_plan_mode` call whose
  `approved` is `true`. The session manager applies it where it accepts the response — before the live
  tool resumes, or before a late (post-restart) response starts its turn — so the gate is already open
  when the agent acts on the approval. The rest of the response belongs to the extension.

## What the gate is not

Plan mode guards a **cooperative** agent against accidental mutation while it plans. It is not a
sandbox: the bash rules are an allowlist of argv shapes, not an isolation boundary, and they do not defend
against an adversarial model, a hostile repository configuration (git config and attributes can run
programs for some read commands), or a read-only command given an output-file operand the rules do not
model. Real isolation belongs to the host's permission and trust layers.

## Why the gate is core, not the extension's

`sessionExtensions(session)` services carry the interactive-tool mailbox, extension settings and workspace
files; they cannot read or set a chat's plan mode. Rather than widen the extension contract with a plan-mode
member, the gate stays in core: it must keep applying while the plan-mode extension is switched off (the
composer still offers plan mode), and delegated children — whose factories have no per-session services —
need it too. The host therefore knows one extension tool by name, `exit_plan_mode`, for its allowlist,
activation and approval, the way it knows `web_search` for the headless-search policy.
