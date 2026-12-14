---
id: module-ext-pm
type: module-design
status: draft
title: PM extension — "Your to-dos" from the PM project manager
parent: module-thinkrail-extensions
depends-on: [module-extension-api, module-ui, module-locales]
references: [submodule-server-extensions, submodule-web-extensions, submodule-web-shell, module-ext-session-insights]
tags: [extensions, pm]
---

## Responsibility

PM is a project manager for the user's Claude Code sessions: a daemon that watches them, plus a PM
session that relays messages between them and the user. It runs outside ThinkRail. Sessions lodge their
questions for the user with `pm ask` and keep working on a stated assumption (`assumed`). They also hand
the user actions (sudo commands, hardware steps, reviews) and infos (finished work, findings, handoffs,
decisions, alerts).

This extension is ThinkRail's view of that list. It adds a **"Your to-dos"** panel, scoped to a project,
where the user answers or resolves each item in one click. The PM session then delivers the answer back to
the session that asked. The extension is built in because only built-ins may declare queries and panels
([[module-thinkrail-extensions]]). It is on by default and can be switched off in Settings → Extensions &
skills.

## Boundary

- **`api.ts`** is the shared contract of the two halves: types and constants only.
  - `PM_API_VERSION` (1).
  - The query names `todos.list`, `todos.resolve`, `todos.status`, `todos.badge`.
  - The parsed shapes: items, groups, the scoped view, liveness, and the answers.
- **`./server`** default-exports `defineServerExtension({ name: "pm", title: "Your to-dos",
  extensions: [], apiVersion: PM_API_VERSION, queries })`. It has no tools, skills or session factories.
  It imports only `extension-api/server` and Node built-ins. Building the query table does no I/O. The
  host aborts the table's `signal` when the extension is switched off, and that drops the cached reader.
  - `todos.list { projectId, mode: auto|project|all, includeResolved, since? }`. Answers:
    - `ok`, with `stamp`, `daemon` liveness and the scoped `view`. The view holds the open groups (each
      with its `session` name, also under "No project"), the 50 most recent resolved rows (each with the
      group's `sessionId`), and the counts of actions and infos;
    - `unchanged`, when `since` equals the stamp;
    - `missing`, `unreadable` or `schema`.

    The stamp hashes what the panel shows (the view and whether the daemon is alive). It ignores PM's
    `rev` and the heartbeat time, which change without anything visible changing.
  - `todos.resolve { todoId, action: done|dismiss|answer|reopen, note?, answer? }`. It refuses an id PM
    doesn't list (any status counts, which is how Reopen works) and invalid text, before writing. Answers
    are `{ ok: true, id, at }` or `{ ok: false, code: invalid|unknown_todo|unavailable, field?, message }`.
  - `todos.badge { projectId }` returns `{ count }`: the open questions in auto scope. A missing or bad
    file counts 0.
  - `todos.status` returns both paths, the file state, `rev` and liveness.
- **`./web`** default-exports `defineWebExtension({ name: "pm", panels: { todos }, commands })`.
  - The `todos` panel is scoped `project`. It has a rail icon whose global command `pm.openTodos` (⌃⌥P /
    Ctrl+Alt+P, rebindable) opens it. Its badge is `todos.badge` ("n open questions").
  - The panel reaches the host only through `PanelHost`. Strings are `pm.*` keys (English only), plus
    `settings.extensions.pm.description`.

## Files

PM and the extension never write the same file.

- **Reads** `todos.json` in PM's state folder: `PM_STATE_DIR`, else `$XDG_STATE_HOME/pm`, else
  `~/.local/state/pm`.
  - Only the PM daemon writes it, atomically.
  - The reader re-parses only when inode, size or modification time change.
  - Parsing is tolerant. The schema must be exactly 1. An item without an id, title or creation time is
    skipped. Values from a newer daemon never hide an item: an unknown kind reads as `action`, an unknown
    category as `other`, an unknown priority as `normal`, and an unknown status as `unknown`, which is
    listed with the open items but not counted in the badge (it may be a closed state).
  - The daemon counts as alive while its heartbeat is at most 15 s old.
- **Writes** one click file per action into `resolutions/` under the extension's own data folder
  (`<ThinkRail data dir>/extensions/pm/`), and nowhere else.
  - The file is named `<UTC>-panel-<6 hex>.json`. It is written as a temporary file, synced, then renamed.
  - It holds `{ v: 1, id, todo_id, action, note, answer, at, by: "user:panel" }`.
  - The daemon reads that folder and keeps its own record of the ids it has processed. It never modifies
    the folder.
  - The daemon decides who resolved an item from where the file came from (`user:panel`), not from what
    the file says.

## The panel

- **Polling.**
  - `todos.list` is asked 2 s after each answer, only while the page is visible. A poll that comes due
    while the page is hidden runs when it shows again.
  - The last stamp goes along as `since`, and an `unchanged` answer keeps the view.
  - New params or Retry abort the ask in flight and ask again without a stamp. The last list stays visible
    (`aria-busy`) meanwhile.
  - A failed ask keeps a list already shown under an error bar with Retry, and asks again on its own,
    backing off from 2 s doubling to 30 s; an answer resets the pause. The extension switched off, or an
    older host, stops the loop until Retry.
  - Resolved rows are always asked for, because the collapsed section shows their count.
- **Toolbar.**
  - Scope: "This project" or "All sessions". The default `auto` means all sessions in the PM project and
    this project elsewhere. Picking what auto would show saves `auto`.
  - Filter: All, "Need to do · n" (actions) or "Need to know · n" (infos).
  - Scope, filter and whether Resolved is open are saved per tab (`viewState`).
- **Groups.** Each group is a session. Its header shows the session's name ("No project" plus the name for
  an unmapped one) and a state badge. Waiting and blocked badges are amber, working and starting blue, the
  rest grey. A state the panel doesn't know is shown as PM wrote it.
- **Cards.** Each card shows:
  - the category icon and label, "Urgent" (with a red border) or "Low priority";
  - the title, the why, and the detail with its line breaks kept;
  - for a question, "Assuming: …" and "Asked n×";
  - PM's notes;
  - the command, with a copy button and "Run on <machine>".

  Controls by kind:
  - **Question:** one button per option; "Go with <assumed>"; an Answer box with "Send answer"; Done;
    Dismiss. Text in the Answer box goes as a note with Done or Dismiss.
  - **Permission:** a hint (approve it in the session's terminal) and Dismiss.
  - **Other actions:** a Note box, Done and Dismiss.
  - **Infos:** a Note box, Acknowledge (sent as done) and Dismiss.

  After a click the card shows "Resolving…" with its controls off until the list reflects the click, or
  for 30 s. The list reflects it when the item leaves the open list (or returns to it for Reopen). A
  refusal shows the server's message; any other failure shows "Couldn't send this to PM. Try again.".
  After an accepted click the panel asks again at once and calls `refreshBadge`. It calls `refreshBadge` again
  whenever a new list arrives, because the first call can come before PM's daemon has read the click file.
- **Resolved.** A collapsed section, "Resolved · n". Each row shows:
  - the title, the status and the group;
  - the answer and the note;
  - a delivery line: "Delivered to <to> at <time>", "Answered, waiting for PM to deliver", or "Session
    ended, answer not delivered" with a copyable `claude --resume '<session id>' 'The user answered: …'`.
    When PM recorded an address (such as `uds:/tmp/…sock`) or no recipient, `<to>` is the row's group.
    The command quotes for a POSIX shell, since the answer is free text;
  - Reopen.
- **Banner and states.**
  - While the daemon is down, a banner shows `launchctl kickstart -k gui/$UID/com.pm.daemon` and how long
    ago the last heartbeat was. That age keeps growing between unchanged answers.
  - Each of these has its own text: loading; no file yet (`pm install --enable` and the path); an
    unreadable file; another schema; switched off; failed (Retry); an older host; nothing in this project
    ("Show all sessions"); nothing at all; nothing under the filter.

## Decisions

- **Built in, one fork branch.** Installed extensions cannot declare queries or panels.
- **One writer per file.** The panel reads PM's file and writes only its own folder. PM's state stays
  consistent however the panel fails, and any other UI can replace the panel by keeping these two rules.
- **Polling with a content stamp, not a watcher.** The file is small and local. A 2 s poll that is paused
  while hidden costs almost nothing.
- **The session id rides on resolved rows** (`ResolvedRow.sessionId`), so the resume command never has to
  parse a group key: job and CLI keys have other shapes.

## Verification

- `server/*.test.ts` covers:
  - the reader: the golden fixture copied from PM, schema refusal, tolerance, path order, the cache;
  - scoping and sorting, including the group `session` and the resolved `sessionId`;
  - the click files: names, shape, collisions, no temp file left behind, validation;
  - every query end to end.
- `web/poller.test.ts` drives the poll loop against a fake host:
  - `since` and `unchanged`;
  - aborting on new params, and ignoring late answers;
  - mapping error codes and other API versions;
  - pausing while hidden;
  - Retry and refresh.
- `web/load.test.ts` and `web/model.test.ts` cover:
  - reading answers and clicks;
  - filtering, state tones, the delivery line, and shell quoting of the resume command;
  - heartbeat age and times;
  - pending marks;
  - view state and the auto scope.
- `web/render.test.tsx` renders every state and card statically: question, permission, other action,
  info; Resolving and failed marks; the daemon banner; each resolved row's delivery line; each empty and
  error state.
- `apps/web/src/extensions/registry.test.ts` pins the panel, rail command, badge and chord across platforms.
- The artifact smoke probes `todos.badge` (`packages/artifact-tests`).
