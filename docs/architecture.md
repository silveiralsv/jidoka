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
  `verifying`, `publishing`, `pr_open`, `done`, `blocked`, `failed`);
- the dashboard and the scheduler read it, and write it only at a few
  points (below).

No session sends a message to another session. A session that dies leaves
its state file, and a session that starts again reads it first.

A state file is Markdown with a frontmatter:

```yaml
---
ticket: ACM-412
kind: work_order          # none for an older file
shape: child              # single | parent | child
parent: ACM-400           # a child's parent, else none
depends_on: ACM-411       # the children that must be done first, else none
repo: ~/www/app-alfa
worktree: ~/www/app-alfa-acm-412
lead: lead-acm-412
account: claude-acme      # the account the Lead runs on, set when it starts
score: 9
status: running
updated: 2026-12-07T10:15:00-03:00
---
```

Sections: `## Log` (one line per change: `- <time> <what happened>`),
`## Files touched`, `## Score`, `## Planned files`, `## Needs you` (the open
asks) and `## Answered`.

The format did not change from the earlier versions of jidoka. A file
without `kind` is read as a single ticket. The parser never rewrites a file,
and nothing migrates the old files.

### Who writes what

| Writer | Writes |
| --- | --- |
| Planner | the whole file while it plans; `waiting_approval`, `ready`, `failed` |
| Lead | its phase, `pr:`, `## Files touched`, `## Needs you`, the Log |
| Dashboard | a new file (`planning`) from "Planejar", or `failed` when the Planner cannot open; `on_hold`, `ready` or `running` when you pause or resume a parent |
| Scheduler | a new file (`planning`) from the auto-intake watch; `running`, `lead:` and `worktree:` when it starts a Lead; `ready` again when the start fails; a parent's `running` and `done` |

Each change that the dashboard or the scheduler makes to a file goes through
`lib/state-write.ts`. It changes the named frontmatter fields, sets
`updated:`, appends one Log line, and keeps every other byte. It writes a
temp file and renames it, so a reader never sees half a file.

## 2. The six statuses

`lib/status.ts` is the only module that translates the raw `status:` value
to one of the six statuses. The screens call `statusOf()` and never compare
raw values.

| Raw `status:` | Status |
| --- | --- |
| none, `idle`, `queued`, `new`, `todo` | Todo |
| `planning`, `designing`, `design_ready`, `plan_ready`, `waiting_approval`, `approved`, `ready`, `on_hold` | Planned |
| `running`, `testing`, `implementing`, `verifying`, `publishing`, `promoting`, `monitoring`, any unknown word | Running |
| `pr_open` | PR open |
| `blocked`, `failed` | Blocked |
| `done`, `cancelled`, `closed` | Done |

Only the first word counts, in any case. A few modules still read raw
values on purpose, because they implement the protocol: `lib/work-orders.ts`
(what you may do now), `lib/work-order-actions.ts` and `lib/intake.ts` (what
they write), and `runner/decide.ts` and `runner/apply.ts` (the scheduler). A
test (`test/source-scan.test.ts`) keeps that list closed.

## 3. Modules

All paths are under `dashboard/`. The pages call the API modules in `lib/`;
the `lib/sources/` modules read the raw data.

| Module | What it does |
| --- | --- |
| `lib/state-parse.ts` | Parses a `state.md`: frontmatter, Log, files touched, the ticket's link and its pull request. Pure. |
| `lib/sources/states.ts` | Reads every `<workflows>/*/state.md` and keeps each parsed file until it changes. |
| `lib/status.ts` | The six statuses and `statusOf()`. |
| `lib/work-orders.ts` | The work orders: parents with their children, by client, the board counts and filters, and the detail page (goal, plan, Paper link, asks, score, and which buttons apply). |
| `lib/work-order-actions.ts` | Approve, stop, ask for changes, answer an ask, pause and resume a parent. Checks the identity first. |
| `lib/accounts.ts` | The accounts of the machine (one per `~/.claude*` folder with `projects/`) and the account of a repository. |
| `lib/herdr.ts` | Herdr spaces, tabs and sessions: their names, and the `herdr-app` and `hc run` commands that open, find, rename and close them. |
| `lib/sources/herdr.ts` | The `hc` binary, the shared command runner, and which terminals belong to this machine. |
| `lib/chats.ts` | The chats: every live Claude terminal of this machine, its messages (from the transcript), sending a message, and opening a new chat. |
| `lib/intake.ts` | A new work order and its Planner, for "Planejar" and for the auto-intake watch. |
| `lib/plan-link.ts` | What a pasted link is: the ticket, the title, and the client it suggests. |
| `lib/client-settings.ts` | The one reader and writer of `<workflows>/settings.json`: the clients and the post-PR skill of each client. |
| `lib/secrets.ts` | The one module that touches the Linear token file. |
| `lib/linear.ts` | Read-only calls to the Linear API with a client's token. |
| `lib/notifications.ts` | The Notificações page: the Linear notifications of each client. |
| `lib/usage-limits.ts` | The week and 5-hour limits of each account and the context of each session, from the files of the status line tap. |
| `lib/costs.ts` | The Custos page: the cost of the transcripts by agent, space, skill, model, ticket and day. |
| `lib/tailnet.ts` | This Mac and the owner's devices on the tailnet (`tailscale status --json`). |
| `lib/auth.ts` | Who may write: the owner's Tailscale login, or a local request. |
| `runner/decide.ts` | The scheduler's decision. A pure function: state files, live sessions, pull request states and limits in; actions out. |
| `runner/apply.ts` | Runs one action of `decide()`. |
| `runner/main.ts` | The scheduler process: reads the input, calls `decide()`, applies the actions, holds the lock, and loops. |
| `runner/intake.ts` | The auto-intake watch. |

The dashboard and the scheduler never call a model. Their only commands are
`hc`, `herdr-app`, `gh`, `git`, `bash` (the worktree sweep) and `tailscale`.

### Sessions

A session that jidoka opens is a herdr-core terminal in a tab of a Herdr
space. A board has a head space, for its Planners and chats, and one space per
ticket for its Lead, in the ticket's worktree: Herdr's sidebar lists a
worktree's space under the first space on the repository's main checkout, so
the tickets show under their board. An account in no board has one space per
root work order.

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

- it is a v2 work order (`kind: work_order`), `single` or `child`, with
  `status: ready`;
- no live Lead has its ticket;
- its parent is not `done` or `cancelled`, and not `on_hold`;
- every ticket in `depends_on` is `done` or `cancelled`;
- it has a repository (`repo:` is not `none`); a work order of an org board
  gets one from its Planner, and waits as `no_repo` until then;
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

The oldest work order starts first. To start a Lead, the scheduler:

1. creates the worktree `<repo>-<ticket>` next to the repository (a detached
   checkout of the origin's default branch), or reuses it;
2. opens the board's head space and the ticket's own space, or reuses them
   (`.runner/spaces.json`); for a client in no board, the root work order's
   space;
3. writes `status: running`, `lead:` and `worktree:` to the state file;
4. opens the Lead's session with its brief. When this fails, it sets the
   status back to `ready`.

A parent becomes `running` when its first child starts, and `done` when
every child is `done` or `cancelled`.

### What closes a session

- A Planner, when its work order leaves `planning`, `designing` and
  `waiting_approval`.
- A Lead whose work order is `cancelled`. Its worktree stays.
- A Lead whose work order is `done`, when its pull request is merged or it
  has none. When `gh` cannot read the pull request, the Lead stays. A pull
  request closed without a merge keeps the Lead and shows as a reason.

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
the client's Linear token. Each ticket that has no work order yet gets a
Planner on the client's first repository, at most 3 per client per pass. The
Planner's brief says `Auto-intake: on`, so a plan with a score of 8 or more
and no criterion at 0 runs after the veto window. A plan from "Planejar"
always waits for the user.

A board with auto intake on does the same with its own tokens, at most 3 per
board, in the repository it remembers for the ticket's team or project. An
org board (`boards.<id>.orgs`, the GitHub organizations, and `.home`, the
folder of their checkouts) asks for no repository: every Todo ticket gets a
Planner in `home` with `Repo: none` and the board's repositories under
`Repos:` (the main checkouts of `home` whose GitHub `origin` owner is one of
`orgs`, read with `git remote get-url origin`). The Planner picks one, or
splits the work into one child per repository. "Planejar" does the same for
an org board's task.

### Alarms

Each pass also records what stopped with no known reason, in
`.runner/alarms.json`: a Lead or a Planner whose turn ended while its work
order still runs or plans, a session in an error that is not the account's
limit, a running work order with no live session, a ready work order with no
repository, and the same error line for a ticket in two passes in a row (an
intake error: in two intake watches in a row). A condition becomes an alarm
after 30 minutes (a repeated error at once) and goes away by itself when it
stops. What waits for the person (an open ask, a plan to approve, the veto
window, a session waiting for its limit to reset) is never an alarm. The
dashboard reads the file, never writes it: Notificações lists the alarms
first, they count in its badge, a task with one needs you on Tasks, and a
file older than 5 minutes is the alarm "scheduler not running".

## 5. Secrets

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

## 6. Files under the workflows root

| Path | Written by | What it holds |
| --- | --- | --- |
| `<TICKET>/state.md` | the sessions, the dashboard, the scheduler | the work order (section 1) |
| `<TICKET>/goal.md`, `plan.md` | the Planner | the finish line and the plan, or links into the vault |
| `<TICKET>/evidences/` | the evidence verifier | screenshots and logs |
| `settings.json` | Configurações | `clients.<account>.{repos, maxParallel, autoIntake, onPrOpen.skill}` (an older `repos.<repo>.onPrOpen.skill` is read only) |
| `.runner/lock` | the scheduler | the pid of the scheduler that runs |
| `.runner/alarms.json` | the scheduler | the alarms, and the first time each condition was seen |
| `.runner/spaces.json` | the scheduler, "Planejar" | the Herdr spaces: each board's head (`board:<id>`), each ticket's Lead space, and each root work order of an account in no board |
| `.runner/runner.log` | the LaunchAgent | one line per action and per error |
| `.usage/<account>/<session>.json` | the status line tap | the session's context, the account's 5-hour and week limits, the model and the folder |

The scheduler watches only `<TICKET>/state.md` and `settings.json`, so its
own writes under `.runner/` never wake it.
