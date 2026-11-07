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
  same gate); pi's MCP resource tools `list_mcp_resources`, `list_mcp_resource_templates`,
  `read_mcp_resource`; `exit_plan_mode`; an `mcp__*` tool whose `annotations.readOnlyHint` is `true` (the MCP
  confirmation precedent in [[submodule-server-agent-mcp]]); `bash` and `background_command start` only
  when `isSafeCommand(command)` passes, plus `background_command list|output`. Everything else — `edit`,
  `write`, `request_review`, `background_command stop`, unannotated MCP tools, unknown extension tools — is
  blocked. Edit and write stay in the tool list: changing tools mid-run is deferred to `agent_settled`, and
  an approval arrives mid-run, so the gate is the only enforcement.
- **`isSafeCommand`** gates `bash` and `background_command start`. It is a small, explicit allowlist, and
  everything it does not name is denied:
  - **Bytes first.** Any control character except tab — U+0000–U+0008, U+000A–U+001F (so CR, LF, VT,
    FF), U+007F and C1 U+0080–U+009F — anywhere in the command, quoted or not, refuses it: bash drops NUL
    bytes when it reads a command from stdin (pi's transport for the WSL launcher), which would turn a
    quoted `;` live. Any non-ASCII character outside single quotes refuses it too: in legacy multibyte
    locales (SJIS, GBK, GB18030, Big5) bash folds a following backslash into the character, so an escaped
    `\;` or a closing `"` goes live. Single-quoted text may hold non-ASCII (`'` is never a trail byte).
  - **Parse.** A shell-word tokenizer (single and double quotes, backslash escapes) turns the
    command into argv per pipeline stage; anything it cannot parse confidently is refused. Refused
    metasyntax: `;`, `&`, `&&`, `||`, `|&`, newlines, backticks, any `$` outside single quotes (command,
    process and parameter substitution), `<(` / `>(`, every redirection (`>`, `>>`, `<`, `2>`, `&>`, heredocs),
    subshells `( )`, brace grouping or expansion `{ }`, and a word-initial `#`. Only plain `|` pipelines
    remain, and **every stage** must pass. Checks run on the parsed argv, so quoting or escaping an option
    (`sort '--output=x'`, `\rm`) changes nothing.
  - **Commands** are matched by exact first word — no paths, no `VAR=x cmd` assignments, no unknown names.
    Free readers (any arguments, globs allowed): `cat head tail grep ls pwd echo wc diff stat du df which
    printenv uname whoami jq` — external programs plus `echo`/`pwd`, none of which evaluates a variable
    name, an arithmetic expression or an array subscript. Bash evaluates `$(…)` inside a subscript
    (`printf -v 'a[$(cmd)]'` and `test -v` run it on bash 4+), so every such builtin stays off the list:
    `printf`, `test`/`[`/`[[`, `read`, `let`, `declare`/`typeset`/`local`/`export`, `mapfile`/`readarray`,
    `wait`, `getopts`, `eval`, `source`/`.`, `command`, `builtin`, `exec`, `type`, `set`/`shopt`/`unset`,
    and the wrappers `env`, `xargs`, `time`, `nice`, `nohup`, `timeout`, `sudo`.
  - **Explicit safe flags** for every command whose options can write or execute: a flag that is not on its
    list is denied, long options must match exactly (no abbreviations), short clusters are read letter by
    letter, a short flag that takes a value must stand alone or **end** its cluster and takes the next word
    (an attached value — `-L2`, `-t,`, `-U3` — is refused, since tree, unlike getopt, keeps parsing the
    cluster after a value letter: `-Lo 2 OUT` would write `OUT`), unquoted globs are denied, and **`--`
    never ends the checks** — every word after it is still
    checked, so an option smuggled behind `--` (or used as another option's value, `sort -T -- -o`) is
    refused. A value an option consumes may not start with `-`.
    - `rg`: `-n -N -i -S -s -w -x -F -l -c -v -o -U -u -H`, `-e -g -t -T -A -B -C -m -d` with a value, and
      their long forms plus `--iglob` (valued), `--files-without-match`, `--no-filename`, `--hidden
      --no-ignore --files --heading --no-heading --follow`, and `--color` with a value. No
      `--pre`, `--pre-glob`, `-z`/`--search-zip`, `-f`, `--hostname-bin`.
    - `sort`: `-n -r -u -f -h -V`, `-k`/`-t` with a value (and their long forms). No `-o`, `-T`,
      `--compress-program`, `--files0-from`.
    - `tree`: `-a -d -f -C`, `-L`/`-I`/`-P` with a value, `--gitignore --noreport --dirsfirst`. No `-o`,
      `-R`, `-H`, `--fromfile`.
    - `uniq`: `-c -d -i -u` (and long forms), **stdin only** — no operand at all, a bare `-` counts as one.
    - `find`: paths plus the predicates `-name -iname -path -ipath -regex -iregex -type -maxdepth -mindepth
      -newer -mtime -mmin -size` (each with a value; a value may start with `-` only as a signed number) and
      `-L -not ! ( ) -o -or -a -and -print -print0 -prune -empty`. Every action is denied (`-delete`, `-exec`,
      `-execdir`, `-ok`, `-okdir`, `-fprint`, `-fprint0`, `-fprintf`, `-fls`, …).
    - `git`: no global option except `--no-pager`/`-P`; `status`, `log`, `diff`, `show`, `blame`, `grep`,
      `ls-files` and `rev-parse` each with their own short flag list (formats, stats, `--cached`, line
      ranges, `-e` patterns …; git's optional-argument options — `--format`/`--pretty`/`--date`,
      `--unified`, `--untracked-files` — are accepted only with an attached `=value`, as git parses them; never `--output`, `--ext-diff`, `--textconv`, `-O`/`--open-files-in-pager`);
      `branch` only in its listing forms; `remote` only bare, `-v` or `get-url <name>`; `config` only
      `--get`/`--get-all`/`--list`/`-l`. Every other subcommand is denied.
  - **Not allowlisted:** every runtime, interpreter and package manager (`node`, `python`, `python3`, `bun`,
    `deno`, `ruby`, `perl`, `npm`, `npx`, `yarn`, `pnpm`, `pip`, `cargo`, `go`, `make`, …) — they execute
    repo-configured or piped code (`python3 -v` runs stdin); `sed`, `awk`, `curl`, `wget`, `less`/`more`,
    `fd`, `bat`, `file`, `date`, `cd`. Version checks read the files instead. Reading is covered by the
    free readers and the agent's own read tools; denials are conservative, never guessed at.
- **Persistence.** The flag is a session custom entry `PLAN_MODE_ENTRY` (`"thinkrail-plan-mode"`,
  `{ on: boolean }`); `planModeOf(entries)` is the latest one on a branch, `false` when there is none, so
  every chat starts with plan mode off and pi's own transcript carries the flag across restarts.
- **Approval** (`approvesPlan(toolName, response)`): a response to an `exit_plan_mode` call whose
  `approved` is `true` and whose `feedback` is absent or a string — the same shape the extension's tool
  accepts, so the host never opens the gate for a response the tool then rejects. The session manager applies it where it accepts the response — before the live
  tool resumes, or before a late (post-restart) response starts its turn — so the gate is already open
  when the agent acts on the approval. The rest of the response belongs to the extension.

## What the gate is not

Plan mode guards a **cooperative** agent against accidental mutation while it plans. It is not a
sandbox: the bash rules are an allowlist of argv shapes, not an isolation boundary, and they do not defend
against an adversarial model, a hostile repository configuration (git config and attributes can run
programs for some read commands), or a read-only command given an output-file operand the rules do not
model. Real isolation belongs to the host's permission and trust layers.

Known limitations, by environment (documented, not gated):
- a `grep` that resolves to **ugrep** has `--filter`/`--pager` (run programs) and `--save-config` (writes);
  the free-reader rule assumes GNU, BSD or BusyBox grep;
- on Windows, an MSYS2/Cygwin bash that resolves `sort` to `C:\Windows\System32\sort.exe` would honour
  `sort //O target src` (the `/O` is an operand to the gate); Git for Windows' bash puts `/usr/bin` first;
- a non-bash `shellPath` such as **fish** parses differently (`\'` escapes inside single quotes); the
  tokenizer models bash only, and `shellCommandPrefix` / `BASH_ENV` can change what a command means;
- **unbounded output** (`cat /dev/zero`, `tail -f`) streams into pi's uncapped output file until the run is
  stopped;
- `git status` refreshes and **rewrites `.git/index`** (stat data) — expected for the read the brief requires.

## Why the gate is core, not the extension's

`sessionExtensions(session)` services carry the interactive-tool mailbox, extension settings and workspace
files; they cannot read or set a chat's plan mode. Rather than widen the extension contract with a plan-mode
member, the gate stays in core: it must keep applying while the plan-mode extension is switched off (the
composer still offers plan mode), and delegated children — whose factories have no per-session services —
need it too. The host therefore knows one extension tool by name, `exit_plan_mode`, for its allowlist,
activation and approval, the way it knows `web_search` for the headless-search policy.
