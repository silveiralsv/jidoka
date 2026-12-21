---
name: jidoka
description: Read, monitor, report on and operate the jidoka line from any session - the tickets of the tracker boards, the stage of each work order, what is stuck and what needs the user. It reads the line with the `pnpm jidoka` CLI (the same data as the dashboard, no model), tells what is stuck and why, and, only when the user asks, pauses, resumes, plans or closes a ticket. It never approves a plan, never answers an ask, and never edits a state file by hand. Use when the user says "/jidoka", "status do jidoka", "monitora o jidoka", "o que está travado", "o que precisa de mim no jidoka", "pausa esse ticket", "retoma esse ticket", "what is the line doing", "monitor the line", "what is stuck", or "pause this ticket".
---

# jidoka: read and operate the line

## The line

- jidoka takes tickets from tracker boards (Linear, Shortcut). Each ticket
  that jidoka works on has a work order: `~/claude-workflows/<TICKET>/state.md`.
- A Planner session writes the plan of a ticket. The user approves it.
- A Lead session runs the ticket: tests first, the implementation, the
  review, the evidence, the pull request. Then it follows the pull request.
- A scheduler with no model starts and closes the sessions, and keeps the
  board and the work orders in step.
- A dashboard shows the line. This skill reads the same data from a shell.

## Vocabulary

- **Board column**: the column of the ticket on its board, read from the
  tracker. It is the only status of a ticket. Each team has its own columns.
- **Stage**: what jidoka does with the ticket now. It is metadata of the
  work order, read from the raw `status:` of its state file.
- **Marks**: what holds the work order at its stage.
- **Ended**: the work order is finished. It has no stage and no marks.

| Stage | pt-BR | Raw `status:` | What happens |
| --- | --- | --- | --- |
| `plan` | planejar | `planning`, `designing` | The Planner writes the plan. |
| `review` | avaliar | `plan_ready`, `design_ready`, `waiting_approval` | The user evaluates the plan. |
| `execute` | executar | `approved`, `ready` (both with the mark `queued`), `running`, `testing`, `implementing`, `verifying`, `publishing`, `promoting`, any unknown word | The Lead runs the ticket, from the first test to the pull request. |
| `pr` | acompanhar PR | `pr_open`, `monitoring` | The pull request is open. The Lead follows it. |
| `merge` | mergear | `merging` | The pull request is approved and the merge is in progress. |

| Other raw `status:` | Result |
| --- | --- |
| `done` | Ended as `delivered`. |
| `cancelled`, `closed` | Ended as `closed`. |
| `on_hold` | Stopped where it was, with the mark `waits_other`. |
| `blocked`, `failed` | Stopped where it was, with the mark `needs_you`. |
| empty, `idle`, `queued`, `new`, `todo` | Not started: no stage. |

"Stopped where it was" is the stage `pr` when the state file has a `pr:`,
else `execute`.

| Mark | Meaning |
| --- | --- |
| `queued` | Ready to run. It waits for a place, a dependency, or the account's limit. |
| `paused` | `paused:` is set. No Lead starts for it. |
| `needs_you` | An open ask, a plan to approve, a blocked or failed work order, or an alarm of the scheduler. |
| `waits_other` | It waits for a person or a team that is not the user. |
| `project_without_plan` | Its project has no plan record. Register the plan with `register-plan`. |

## Read the line

Run the CLI in the `dashboard/` folder of the jidoka checkout. It reads the
same data as the dashboard, asks each tracker at most once a minute, and
calls no model.

```sh
cd "$(dirname "$(readlink ~/.claude/skills/jidoka)")/../dashboard"
pnpm --silent jidoka status                # every ticket with a live work order
pnpm --silent jidoka status --needs        # only the rows that need the user
pnpm --silent jidoka status --board <id>   # one board
pnpm --silent jidoka status --all          # also tickets with no work order, and ended ones
pnpm --silent jidoka status --json         # the same data as JSON
pnpm --silent jidoka show <ticket>         # one ticket in full
```

For example:

```text
Acme · 2/3 places · 1 queued
  COLUMN       TICKET   STAGE    MARKS      AGE     TITLE
  In Progress  ACM-412  execute  -          35 min  Export rows as CSV
  In Progress  ACM-415  execute  needs_you  3 h     Retry a failed export
  In Review    ACM-409  pr       -          2 d     Send the export by email
  Todo         ACM-420  execute  queued     10 min  Show the export date
  Todo         ACM-431  review   needs_you  2 h     Add a filter to the export list

alarms: lead_stopped ACM-415 (40 min)
```

- The header line of a board: `<board name> · <used>/<max> places · <n> queued`.
  A place is one Lead that the board may run at the same time.
- `COLUMN`: the column of the ticket on its board. This is its status.
- `TICKET`: the ticket id (`ACM-412`; a Shortcut story is `sc-<number>`).
- `STAGE` and `MARKS`: the tables above. An ended work order shows
  `delivered` or `closed` as its stage (only with `--all`).
- `AGE`: the time since the ticket or its state file last changed.
- `TITLE`: the title of the ticket.
- After the boards: one line with the alarms of the scheduler (`alarms: none`
  when there is none), then, only when a tracker did not answer, the line
  `trackers that did not answer: <source> (<kind>)`. The rows of that
  tracker can be missing or old.

`--json` prints one object:

```text
{ syncedAt,
  boards: [{ id, name, places: { used, max }, queued }],
  tasks:  [{ id, title, url, board, column, columnType, stage, end, marks,
             need, waits, pr, workOrder, updatedAt }],
  alarms: [{ kind, ticket, since, seen }],
  errors }
```

`show <ticket>` prints the board, the column, the stage, the marks, what the
ticket waits for, the open asks (`## Needs you`), the pull request, and the
last 10 lines of the Log of the state file.

## Operate the line

Operate only when the user asks. Each command writes the same thing as its
button in the dashboard.

| Command | What it writes |
| --- | --- |
| `pnpm --silent jidoka pause <ticket>...` | `paused: <time>` in each state file (the Pause and Stop buttons). The scheduler sends `PAUSE` to a live Lead and closes its tab. |
| `pnpm --silent jidoka resume <ticket>...` | `paused: none` and `pause_sent: none` (the Resume button). The ticket is back in the queue. |
| `pnpm --silent jidoka plan <ticket>` | A new work order and a Planner for a ticket with no work order (the Plan button). |
| `pnpm --silent jidoka close <ticket>...` | Ends each work order as `cancelled`, with the Log line `cancelled: closed by the user (cli)`. The ticket stays where it is on the board. |
| `pnpm --silent jidoka requeue <ticket>...` | Puts an ended work order back in the queue (`status: ready`, with `pr:` and `board_moved:` empty: a new round). It refuses a ticket that the board has in a done column: reopen the ticket on the board first. |

After a command, run `pnpm --silent jidoka show <ticket>` and tell the user the
result.

## Rules

- Read-only by default. Run `pause`, `resume`, `plan`, `close` or `requeue` only when
  the user asks for that action on that ticket.
- The board always wins. On every pass the scheduler reads the board:
  - a ticket in a done column ends its work order as `done`;
  - a canceled or archived ticket ends it as `cancelled`;
  - a ticket that was the user's and is now assigned to another person ends
    it as `cancelled`;
  - a ticket that jidoka moved forward, and that a person moved back to a
    backlog or todo column, pauses its work order.
- To reopen ended work: the user moves the ticket back on the board, then
  `requeue` puts its work order back in the queue (or `resume` for a paused
  one). Never edit a state file to change what the board
  decided.
- Never edit a `state.md` by hand. Use the commands.
- Never move the column of a ticket that jidoka works on. For a board with
  the setting "Jidoka moves the board", the scheduler moves it: to the
  in-progress column when the Lead starts, to the review column when the
  pull request opens, and to the column after review when the pull request
  is merged. The one exception is to reopen or stop a ticket on purpose.
  That is the user's decision: ask first.
- Never approve a plan and never answer an ask for the user. The user does
  both in the dashboard. Tell the user which ticket waits and for what.
- Never start a second scheduler, and never start a coordinator session of
  an older jidoka. One scheduler runs per workflows folder.

## One ticket, one pull request

A work order opens one pull request, and its ticket ends when that pull
request merges. A Lead that finds the work too large stops and asks the
user to split it into tickets. A state file whose Log says "phase 2 of 3"
or "PR 1 of 2" under one ticket is a problem: report it, with the phases
that are still to do.

## How to tell that a ticket is stuck

A ticket is stuck when one of these is true:

- its stage is `execute`, its state file did not change for 2 hours, and it
  has no mark;
- its stage is `pr` and its state file did not change for 24 hours. Then
  read the pull request:
  `gh pr view <url> --json state,reviewDecision,mergeStateStatus`. An open
  pull request that waits for a human review is not stuck: say who must
  review it;
- it has an alarm (`alarms` in the JSON);
- it has the mark `needs_you`;
- its tracker is in `errors`: the board did not answer, so its rows can be
  old.

Before you report a stuck ticket, run `pnpm --silent jidoka show <ticket>` and
read the last Log lines. The reason is there most of the time.

## The monitor report

Write the report in the user's language. Keep it short.

- Group the bullets by board.
- One bullet per stuck ticket:
  `TICKET — what is stuck — why — what the user must do`.
- Mark each item that was not in the last report as new.
- Say which tickets left the list since the last report, and why (merged,
  answered, closed by the board).
- When nothing changed, write one line with the count, for example
  "No change: 3 tickets still wait for you."

For example:

```text
Acme
- ACM-415 — execute, stopped for 3 h — the Lead asks which export format to
  keep (a1) — answer the ask in the dashboard. (new)
- ACM-431 — plan ready for 2 h — it waits for your approval — approve it or
  ask for changes in the dashboard.
Left the list: ACM-409 (merged).
```

## Where the details are

- `~/claude-workflows/<TICKET>/state.md`: `## Needs you` has the open asks,
  and `## Log` has one line per change. Read it; never write it.
- `~/claude-workflows/.runner/runner.log`: one line per action and per error
  of the scheduler.
- `~/claude-workflows/.runner/alarms.json`: the alarms.
- `docs/architecture.md` in the jidoka checkout: the rules in full, in
  "Board lifecycle" and "The scheduler".
