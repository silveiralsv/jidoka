# Architecture

How jidoka works inside: the files, the modules of the dashboard, and the
rules of the scheduler. The README says what jidoka does; this file says how.

## 1. The state file is the only signal

Each work order has a folder under the workflows root, `<workflows>/<TICKET>/`
(`JIDOKA_WORKFLOWS`, else `~/claude-workflows`). Its `state.md` is the only
signal between the parts:

- the Planner writes it while it plans, and sets `waiting_approval`, then
  `ready`;
- the Lead writes it at every phase change (`testing`, `implementing`,
  `verifying`, `publishing`, `pr_open`, `merging`, `done`, `blocked`,
  `failed`);
- the dashboard, the `pnpm jidoka` CLI and the scheduler read it, and write
  it only at a few points (below).

The state file is not the status of the ticket. The status of a ticket is
its column on the tracker board (section 2). The state file says what
jidoka does with the ticket.

No session sends a message to another session. A session that dies leaves
its state file, and a session that starts again reads it first.

A state file is Markdown with a frontmatter. A work order is one ticket:

```yaml
---
ticket: ACM-412
kind: work_order          # none for an older file
plan: P-BILLING-EXPORT    # the plan record of its project, else none
paused: none              # the time you paused it, else none
pause_sent: none          # the time the scheduler sent PAUSE to its Lead, else none
depends_on: ACM-411       # the tickets that must be done first, else none
repo: ~/www/app-alfa
worktree: ~/www/app-alfa-acm-412
lead: lead-acm-412
account: claude-acme      # the account the Lead runs on, set when it starts
score: 9                  # none for a ticket of a plan record: it has no Planner
board_mine: yes           # the scheduler saw the ticket assigned to the user (section 5)
board_moved: start        # the board steps the scheduler already did: start,review,merged (section 5)
status: running
updated: 2026-12-07T10:15:00-03:00
---
```

Sections: `## Log` (one line per change: `- <time> <what happened>`),
`## Files touched`, `## Score`, `## Planned files`, `## Needs you` (the open
asks) and `## Answered`.

A project (a Linear project, a Shortcut epic, or a parent ticket) is not a
work order. It is a plan record, with `goal.md` and `plan.md` in the same
folder:

```yaml
---
ticket: P-BILLING-EXPORT  # P-<PROJECT NAME>, sc-epic-<id>, or the parent ticket's id
title: "Billing export"
url: https://linear.app/acme/project/billing-export-0a1b2c3d
kind: plan
repo: ~/www/app-alfa      # or none
approved: 2026-12-18T11:00:00-03:00
closed: none              # the time the project ended, else none
updated: 2026-12-18T11:00:00-03:00
---
```

It has a `## Log`, and no status. The user writes it with the
`register-plan` skill, and registering is approving. The scheduler never
starts, changes or closes anything for it.

A file without `kind` is read as a single ticket of an older version. The
parser never rewrites a file.

### Who writes what

| Writer | Writes |
| --- | --- |
| Planner | the whole file while it plans; `waiting_approval`, `ready`, `failed`; a plan record and the tickets' files when its plan splits the ticket |
| Lead | its phase (`merging` is optional: the pull request is approved and its merge started), `pr:`, `## Files touched`, `## Needs you`, the Log; on `PAUSE`, the Log line `paused: <where it stopped>` and `ready` |
| `register-plan` | a plan record, and a `ready` file with `plan:` and `depends_on` for each ticket of the plan |
| Dashboard | a new file (`planning`) from "Planejar", or `failed` when the Planner cannot open; `paused: <time>` when you pause or stop a ticket, `paused: none` and `pause_sent: none` when you resume it; `plan: none` and a Planner from "plan only this ticket" |
| `pnpm jidoka` | the same writes as the dashboard for `pause`, `resume` and `plan`; `cancelled` for `close`; `ready` for `requeue` (an ended work order whose ticket is open on the board) |
| Scheduler | a new file from the auto-intake watch (`planning`, or `ready` with `plan:`); `running`, `lead:` and `worktree:` when it starts a Lead; `ready` again when the start fails; `pause_sent:` when it sends `PAUSE`; `ready` and the Log line `paused: closed without a note` when a Lead does not answer `PAUSE`; in the board step (section 5): `board_mine: yes`, `board_moved:`, `done` or `cancelled` when the board ended the ticket, and `paused: <time>` when a person moved the ticket back |

Each change that the dashboard or the scheduler makes to a file goes through
`lib/state-write.ts`. It changes the named frontmatter fields, sets
`updated:`, appends one Log line, and keeps every other byte. It writes a
temp file and renames it, so a reader never sees half a file.

### Migrating from parents and children

An earlier version had parent work orders (`shape: parent`) and child
tickets (`shape: child`, `parent:`). A migration turns each parent into a
plan record, each child into a ticket with `plan:`, and each ticket that a
paused parent held into a paused ticket. Do it once, in this order:

1. Stop the scheduler:
   `launchctl bootout gui/$(id -u)/dev.jidoka.runner`. The scheduler must
   not run during the migration: it could start the tickets that a parent's
   pause held.
2. In `dashboard/`, run `pnpm migrate-plans --dry-run`. It writes nothing
   and prints each change. Read it.
3. Run `pnpm migrate-plans`. Beside each file that it changes, it keeps a
   copy `state.md.bak-…`. A file already in the new format does not change,
   so a second run changes nothing.
4. Start the scheduler again (`launchctl bootstrap`, INSTALL.md step 7).

## 2. The column, the stage and the marks

The status of a ticket is the column of its board. jidoka reads it from the
tracker, per team: each board has its own columns. jidoka has no status that
competes with it. `lib/tasks.ts` gives each task its `column` (the name, the
type and the place among the board's columns).

What jidoka does with a ticket is the stage of its work order, with its
marks. `lib/stage.ts` is the only module that translates the raw `status:`
value to a stage. The values that the Planner and the Lead write did not
change.

| Raw `status:` | Stage | Mark |
| --- | --- | --- |
| `planning`, `designing` | `plan` | |
| `plan_ready`, `design_ready`, `waiting_approval` | `review`: the user evaluates the plan | `needs_you` |
| `approved`, `ready` | `execute` | `queued` |
| `running`, `testing`, `implementing`, `verifying`, `publishing`, `promoting`, any unknown word | `execute`: the whole run, from the first test to the pull request | |
| `pr_open`, `monitoring` | `pr` | |
| `merging` | `merge` | |
| `on_hold` | where it stopped: `pr` with a `pr:`, else `execute` | `waits_other` |
| `blocked`, `failed` | where it stopped: `pr` with a `pr:`, else `execute` | `needs_you` |
| `done` | none: ended as `delivered` | |
| `cancelled`, `closed` | none: ended as `closed` | |
| none, `idle`, `queued`, `new`, `todo` | none: not started | |

The marks are `queued`, `paused` (`paused:` is set), `needs_you` (an open
ask, a plan to approve, a blocked or failed work order, an alarm of the
scheduler), `waits_other` and `project_without_plan`. An ended work order
has no stage and no mark.

`merging` is optional. A Lead sets it when its pull request is approved and
the merge starts (a merge queue, auto-merge, or the merge itself), and sets
`done` when the pull request is merged. A Lead that never sets it is still
correct.

`lib/status.ts` still translates the raw value to six groups, with
`statusOf()`. They are not the status of a ticket. The work order pages,
the alarms, and a work order that no tracker has a ticket for use them:

| Raw `status:` | Status |
| --- | --- |
| none, `idle`, `queued`, `new`, `todo` | Todo |
| `planning`, `designing`, `design_ready`, `plan_ready`, `waiting_approval`, `approved`, `ready` | Planned |
| `running`, `testing`, `implementing`, `verifying`, `publishing`, `promoting`, `monitoring`, any unknown word | Running |
| `pr_open` | PR open |
| `blocked`, `failed` | Blocked |
| `done`, `cancelled`, `closed` | Done |

Only the first word counts, in any case. `paused` is a field, not a status:
a ticket with a time in `paused:` has the mark `paused`, whatever its
stage. A plan record has no status and is not in the list. A few modules still read raw
values on purpose, because they implement the protocol: `lib/work-orders.ts`
(what you may do now), `lib/work-order-actions.ts` and `lib/intake.ts` (what
they write), `lib/stage.ts` (the stage), and `runner/decide.ts`,
`runner/apply.ts` and `runner/board.ts` (the scheduler). A
test (`test/source-scan.test.ts`) keeps that list closed.

## 3. Modules

All paths are under `dashboard/`. The pages call the API modules in `lib/`;
the `lib/sources/` modules read the raw data.

| Module | What it does |
| --- | --- |
| `lib/state-parse.ts` | Parses a `state.md`: frontmatter, Log, files touched, the ticket's link and its pull request. Pure. |
| `lib/sources/states.ts` | Reads every `<workflows>/*/state.md` and keeps each parsed file until it changes. |
| `lib/status.ts` | The six groups of the raw status and `statusOf()`. |
| `lib/stage.ts` | The stage, the end and the marks of a work order, from its raw `status:`. Pure. |
| `lib/tasks.ts` | The task list (`listTasks`): the tickets of every board with their column, and the stage and marks of their work orders. The dashboard, the scheduler's board step and `pnpm jidoka` read it. |
| `lib/board-columns.ts` | The columns that jidoka moves a ticket to: start, review and merged, from a team's columns or from the names in the settings. Pure. |
| `lib/boards.ts` | The boards of `settings.json`: their accounts, repositories, `moveBoard` and `columns`. |
| `lib/work-orders.ts` | The work orders: one flat row per ticket (a plan record is not a row), the plan label of each row, the board counts and filters, and the detail page (goal, plan, Paper link, asks, score, and which buttons apply). |
| `lib/work-order-actions.ts` | Approve, stop a Planner, ask for changes, answer an ask; pause, stop and resume one ticket or a list of tickets (`pauseTickets`, `resumeTickets`); "plan only this ticket" (`planOnlyThisTicket`). Checks the identity first. |
| `lib/plan-match.ts` | The plan of a ticket that has a project: `findPlan` returns the open plan record of its parent ticket, else of its Linear project (`P-<PROJECT>`), else of its Shortcut epic. The only module that knows "this ticket has a project". Pure. |
| `lib/accounts.ts` | The accounts of the machine (one per `~/.claude*` folder with `projects/`) and the account of a repository. |
| `lib/herdr.ts` | Herdr spaces, tabs and sessions: their names, and the `herdr-app` and `hc run` commands that open, find, rename and close them. |
| `lib/sources/herdr.ts` | The `hc` binary, the shared command runner, and which terminals belong to this machine. |
| `lib/chats.ts` | The chats: every live Claude terminal of this machine, its messages (from the transcript), sending a message, and opening a new chat. |
| `lib/intake.ts` | A new work order and its Planner, for "Planejar" and for the auto-intake watch; for a ticket of a project, a `ready` work order with `plan:` and no Planner (`joinPlan`). |
| `lib/plan-link.ts` | What a pasted link is: the ticket, the title, and the client it suggests. |
| `lib/client-settings.ts` | The one reader and writer of `<workflows>/settings.json`: the clients and the post-PR skill of each client. |
| `lib/secrets.ts` | The one module that touches the Linear token file. |
| `lib/linear.ts` | Calls to the Linear API with a client's or a board's token. All are reads, except `move`: a ticket to a column of its board. |
| `lib/shortcut.ts` | The same for the Shortcut API. |
| `lib/notifications.ts` | The Notificações page: the Linear notifications of each client. |
| `lib/usage-limits.ts` | The week and 5-hour limits of each account and the context of each session, from the files of the status line tap. |
| `lib/costs.ts` | The Custos page: the cost of the transcripts by agent, space, skill, model, ticket and day. |
| `lib/tailnet.ts` | This Mac and the owner's devices on the tailnet (`tailscale status --json`). |
| `lib/auth.ts` | Who may write: the owner's Tailscale login, or a local request. |
| `runner/decide.ts` | The scheduler's decision. A pure function: state files, live sessions, pull request states and limits in; actions out. |
| `runner/apply.ts` | Runs one action of `decide()`. |
| `runner/main.ts` | The scheduler process: reads the input, calls `decide()`, applies the actions, holds the lock, and loops. |
| `runner/intake.ts` | The auto-intake watch. |
| `runner/board.ts` | The board step of a pass: the board always wins, and jidoka moves the board (section 5). |

The dashboard, the scheduler and `pnpm jidoka` never call a model. Their
only commands are `hc`, `herdr-app`, `gh`, `git`, `bash` (the worktree
sweep) and `tailscale`. Only the scheduler's board step writes to a tracker,
and only for a board with `moveBoard`: it moves a ticket to a column.

### Sessions

A session that jidoka opens is a herdr-core terminal in a tab of a Herdr
space. A board has a head space, for its Planners and chats, and one space per
ticket for its Lead, in the ticket's worktree: Herdr's sidebar lists a
worktree's space under the first space on the repository's main checkout, so
the tickets show under their board. An account in no board has one space per
work order.

- labels: `herdr.space`, `role` (`planner`, `lead` or `chat`), `ticket`,
  `client`;
- names: the head space is the board's name (`Acme`); its first tab, `board`,
  is a shell in the board's repository, and a new head goes to the top of the
  list, so the tickets' spaces are listed under it; a Planner's tab is
  `<TICKET> plano <short title>`; a Lead's space is `<TICKET> <short title>`
  and its tab `lead`; with no board,
  the space `<client> · <subject>` and the tabs `plano` and
  `<TICKET> <short title>`;
- the terminal `plan-<ticket>` or `lead-<ticket>`;
- environment: `CLAUDE_CONFIG_DIR` of the client's account,
  `JIDOKA_WORKFLOWS`, `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1` (the
  transcript stays), and `LINEAR_API_KEY` when the client has a token. The
  default account (`~/.claude`) gets no `CLAUDE_CONFIG_DIR`: with the
  variable set, Claude Code looks for its config in that folder and starts
  as a fresh install.

`openSession` starts the session with `hc run`. The app gives that terminal
no `herdr.tab` label, so `openSession` then finds the new tab in
`herdr-app ls` (the tab of the session's space that holds the terminal) and
renames it.

`hc ls` also lists the terminals of other machines, as
`<machine>/<address>`. jidoka drops them before it reads anything: it never
reads, counts or closes another machine's terminal.

## 4. The scheduler

### When it runs

`runner/main.ts` runs one pass at start, one every 60 seconds, and one about
2 seconds after a change to a `<TICKET>/state.md` or to `settings.json`.
Other files never wake it. The 60-second pass covers what changes no file,
such as a merged pull request or a session that died.

One scheduler runs per workflows root: `<workflows>/.runner/lock` holds its
pid. The lock of a dead pid is taken over. A restart reads everything again.

### What starts a Lead

A Lead starts for a work order when all of these are true:

- it is a v2 work order (`kind: work_order`) with `status: ready`;
- it is not paused (`paused: none`);
- no live Lead has its ticket;
- every ticket in `depends_on` is `done` or `cancelled`;
- when `plan:` names a plan, a plan record with that id exists; else it
  waits as `project_without_plan`;
- it has a repository (its `repo:`, else its plan record's `repo:`); a
  work order of an org board gets one from its Planner, and waits as
  `no_repo` until then;
- its repository has a client: the account that ran the repository most, or,
  when that account is in a board, the board's account with the most week
  limit left; a repository no account ran yet goes to the org board whose
  folder has it;
- the client's account used less than 100% of its week limit;
- the client has a free place: fewer live Leads than
  `clients.<account>.maxParallel` (3 by default). A Lead whose work order is
  `pr_open` takes a place: it still works on CI failures and review comments.
  A Lead stopped on its account's limit takes none while the board has another
  account with room; those free at most `maxParallel` places.

The ticket with the highest priority in its tracker starts first, then the
oldest. A paused ticket takes no place, and the next one starts. A plan
record is never a candidate. To start a Lead, the scheduler:

1. creates the worktree `<repo>-<ticket>` next to the repository (a detached
   checkout of the origin's default branch), or reuses it;
2. opens the board's head space and the ticket's own space, or reuses them
   (`.runner/spaces.json`); for a client in no board, the work order's
   space;
3. writes `status: running`, `lead:` and `worktree:` to the state file;
4. opens the Lead's session with its brief. When this fails, it sets the
   status back to `ready`.

The brief of a ticket with `plan:` and of a ticket without it differ only in
the `Plan:` line: the plan record's `plan.md`, or the ticket's own. A ticket
that was paused before gets the line `Resume: paused at <time>`.

### Pause, stop and resume

Pausing and stopping are one write: the dashboard, `pnpm jidoka pause`, or
the scheduler's board step (section 5) sets `paused:` to the time. The
status and `pr:` stay.

- A paused ticket with no live Lead never starts and takes no place.
- A paused ticket with a live Lead: the scheduler sends the message `PAUSE`
  once and writes `pause_sent:`. The Lead finishes its command, writes the
  Log line `paused: <where it stopped and the next step>`, and sets
  `ready`. The scheduler then closes the session. When no note comes in 5
  minutes, it closes the session anyway, sets `ready`, and writes
  `paused: closed without a note`.
- A pull request stays open while its ticket is paused, and no Lead watches
  it until you resume.

Resuming writes `paused: none` and `pause_sent: none`. The ticket is back in
the queue like any `ready` one.

### What closes a session

- A Planner, when its work order leaves `planning`, `designing` and
  `waiting_approval`.
- A Lead whose work order is `cancelled`. Its worktree stays. The board
  step can be the writer of `cancelled` or `done` (section 5).
- A Lead whose work order is `done`, when its pull request is merged or it
  has none. When `gh` cannot read the pull request, the Lead stays. A pull
  request closed without a merge keeps the Lead and shows as a reason.
- A Lead whose ticket is paused, after it answers `PAUSE` (or 5 minutes
  without an answer; see "Pause, stop and resume"). Its worktree stays.

A close is `hc kill`, then `hc rm`. Never `--force`.

### The worktree sweep

After a merge, the scheduler runs `runner/worktree-sweep.sh` on the
repository. The script removes a worktree only when its branch has a merged
pull request and no open one, has no commit the merged pull request does not
have, has no process inside it, and `git worktree remove` accepts it without
`--force`. Then it removes the local branch. It never touches the main
checkout, a detached worktree, or a worktree outside the repository's
parent folder. It logs each removal to `~/claude-workflows/worktree-sweep.log`.

### Fail closed

The pass reads the live sessions with `hc ls` and one `hc get` per live
local terminal. When `hc ls` fails, or any `hc get` fails, the pass does
nothing: an unread terminal could be the Lead of a ticket that would start
twice. An action that fails is logged, and the next pass decides again.

### Auto-intake

At most once every 15 minutes (never in a dry run), for each client with
`autoIntake` on, the scheduler reads the Todo tickets assigned to the user of
the client's Linear token. Each ticket that has no work order yet:

- no project, or a project whose plan record is closed: a Planner on the
  client's first repository, at most 3 per client per pass;
- a project with an open plan record (`lib/plan-match.ts`): no Planner and
  no score; a `ready` work order with `plan:`, in the same queue as every
  ticket;
- a project with no plan record: no Planner; a `ready` work order with
  `plan:` set to the id the plan would have. It waits as
  `project_without_plan`, takes no place, and the Tasks page shows the
  notice. It is not an alarm.

The Planner's brief says `Auto-intake: on`, so a plan with a score of 8 or more
and no criterion at 0 runs after the veto window. A plan from "Planejar"
always waits for the user.

A board with auto intake on does the same with its own tokens, at most 3 per
board, in the repository it remembers for the ticket's team or project. An
org board (`boards.<id>.orgs`, the GitHub organizations, and `.home`, the
folder of their checkouts) asks for no repository: every Todo ticket gets a
Planner in `home` with `Repo: none` and the board's repositories under
`Repos:` (the main checkouts of `home` whose GitHub `origin` owner is one of
`orgs`, read with `git remote get-url origin`). The Planner picks one, or
splits the ticket into one new ticket per repository: the ticket becomes a
plan record, and each new ticket a `ready` work order with `plan:` and its
own `repo:`. "Planejar" does the same for an org board's task.

### Alarms

Each pass also records what stopped with no known reason, in
`.runner/alarms.json`: a Lead or a Planner whose turn ended while its work
order still runs or plans, a session in an error that is not the account's
limit, a running work order with no live session, a ready work order with no
repository, and the same error line for a ticket in two passes in a row (an
intake error: in two intake watches in a row). A failed write of the board
step is such an error line: the next pass tries it again, and it becomes the
alarm `repeated_error`. A condition becomes an alarm
after 30 minutes (a repeated error at once) and goes away by itself when it
stops. What waits for the person (an open ask, a plan to approve, the veto
window, a session waiting for its limit to reset) is never an alarm. The
dashboard reads the file, never writes it: Notificações lists the alarms
first, they count in its badge, a task with one needs you on Tasks, and a
file older than 5 minutes is the alarm "scheduler not running".

## 5. Board lifecycle

The board step (`runner/board.ts`) runs first in every pass. It has two
rule sets. It reads each ticket from the tracker right before it acts, never
from the task list, which can be one minute old. A tracker that does not
answer changes nothing on its board. A work order with no ticket in a
tracker is left alone.

### One ticket, one pull request

The board follows one pull request per ticket: the `review` and `merged`
steps run once, and a merged pull request ends the work order. So a work
order opens one pull request. A Planner whose plan needs several pull
requests splits the ticket; a Lead that finds the work too large stops and
asks the user to split it. The pull request of the round is the frontmatter
`pr:` only: an older URL in the Log is history, and `pnpm jidoka requeue`
starts a round with `pr:` and `board_moved:` empty.

### The board always wins

These rules are always on. They read the tracker and write only the state
file.

- The ticket is in a done column: the work order ends as `done`.
- The ticket is canceled or archived: the work order ends as `cancelled`.
- The ticket is assigned to another person, and it was the user's while the
  work order lived: the work order ends as `cancelled`. "Was the user's" is
  `board_mine: yes` in the state file. The scheduler writes it the first
  time the task list shows the ticket as the user's. A ticket that was
  planned from its link and never was the user's is not closed by this rule.
- A ticket that jidoka moved forward, and that a person moved back to a
  backlog or todo column: the work order is paused (`paused:`), as if the
  user pressed Pause. Resume it with the Resume button or
  `pnpm jidoka resume`.

The scheduler's other rules then close the sessions ("What closes a
session"). To reopen ended work, move the ticket back on the board, then
run `pnpm jidoka requeue <ticket>` (or resume a paused one). Nobody edits the state file against the board.

### jidoka moves the board

These rules apply only to a board with the Settings switch "Jidoka moves the
board". The Lead and the Planner never move a ticket's column: the scheduler
does it, from the raw `status:`.

| Step | When | The ticket goes to |
| --- | --- | --- |
| `start` | a Lead started (`running` and the later `execute` values) | the in-progress column |
| `review` | the pull request opened (`pr_open`, `monitoring`, `merging`) | the review column |
| `merged` | the work order is `done` and has a `pr:` | the first column after review that is not a blocked or held column (for example Ready To Test, In QA), else the first done column |

- Forward only. A ticket that is already at the column, or further, does
  not move.
- Each step once per work order. `board_moved:` in the state file lists the
  steps done, for example `board_moved: start,review`.
- A person who moves the ticket is never undone.
- A queued or stopped work order (`ready`, `approved`, `blocked`, `failed`,
  `on_hold`) moves nothing.
- A work order that ended before the switch was turned on never moves its
  ticket.
- A ticket that is not the user's now is not moved.
- A write that fails is tried again on the next pass, and becomes the alarm
  `repeated_error` in Notificações.

`lib/board-columns.ts` chooses the three columns from the team's columns, by
type and name. A team whose column names do not fit can name them in the
settings. There is no screen for it yet.

### Settings and state-file fields

| Where | Key | What it holds |
| --- | --- | --- |
| `settings.json` | `boards.<id>.moveBoard` | The time the switch was turned on, as an ISO time. With no time, jidoka never writes to that board's tracker. |
| `settings.json` | `boards.<id>.columns.<TEAM>.{start,review,merged}` | The names of that team's columns for the three steps. |
| `state.md` | `board_mine: yes` | The ticket was the user's while the work order lived. Written by the scheduler. |
| `state.md` | `board_moved: start,review,merged` | The steps the scheduler already did for this work order. Written by the scheduler. |

### The dashboard and the CLI

The home page, Overview (`/`), shows the KPIs, one bar per board with its
own columns, the count of work orders per stage, the work orders done per
day for 14 days, and what jidoka moved on the board today. The Tasks page
(`/tasks`) shows the board column, the stage and the marks of each row. With
one board picked, the rows are grouped by the board's columns.

`pnpm jidoka`, run in `dashboard/`, gives the same data to a shell
(`status`, `show`) and the same writes as the dashboard's buttons (`pause`,
`resume`, `plan`), plus `close` and `requeue`. It asks each tracker at most once a minute.
It never approves a plan and never answers an ask. The `jidoka` skill
(`skills/jidoka/SKILL.md`) says how a model reads and operates the line
with it.

## 6. Secrets

The Linear tokens live in one file: `JIDOKA_SECRETS`, else
`~/.config/jidoka/secrets.json`. It is outside the repository and the
workflows root.

```json
{ "linear": { "claude-acme": "<token>" }, "linearWorkspace": { "claude-acme": { "name": "Acme", "urlKey": "acme" } } }
```

- The folder has mode 700 and the file mode 600. A file that the group or
  others can read is refused.
- Only `lib/secrets.ts` (the dashboard) and `bin/jidoka-secret.mjs` (a
  session) read it. No error and no log line holds a token, and a screen
  shows only the last 4 characters.

A session gets its token like this. `openSession` adds a small shell step
before `claude`: it runs `node <JIDOKA_BIN>/jidoka-secret.mjs linear <account>`
inside the session and exports its output as `LINEAR_API_KEY`. So the token
is never on the `hc run` command line, which herdr-core keeps and `ps`
shows. With no token, the session starts without the variable.

## 7. Files under the workflows root

| Path | Written by | What it holds |
| --- | --- | --- |
| `<TICKET>/state.md` | the sessions, the dashboard, the scheduler | the work order (section 1) |
| `<PLAN>/state.md` | `register-plan`, or the Planner of a split | the plan record of a project (section 1) |
| `<TICKET>/goal.md`, `plan.md` | the Planner | the finish line and the plan, or links into the vault |
| `<PLAN>/goal.md`, `plan.md` | `register-plan` | the project's finish line and plan, or links into the vault |
| `<TICKET>/evidences/` | the evidence verifier | screenshots and logs |
| `settings.json` | Configurações | `clients.<account>.{repos, maxParallel, autoIntake, onPrOpen.skill}` (an older `repos.<repo>.onPrOpen.skill` is read only); `boards.<id>`, with `moveBoard` and `columns` (section 5) |
| `.runner/lock` | the scheduler | the pid of the scheduler that runs |
| `.runner/alarms.json` | the scheduler | the alarms, and the first time each condition was seen |
| `.runner/spaces.json` | the scheduler, "Planejar" | the Herdr spaces: each board's head (`board:<id>`), each ticket's Lead space, and each work order of an account in no board |
| `.runner/runner.log` | the LaunchAgent | one line per action and per error |
| `.usage/<account>/<session>.json` | the status line tap | the session's context, the account's 5-hour and week limits, the model and the folder |

The scheduler watches only `<TICKET>/state.md` and `settings.json`, so its
own writes under `.runner/` never wake it.
