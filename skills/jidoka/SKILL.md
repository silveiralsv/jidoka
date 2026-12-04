---
name: jidoka
description: Start the jidoka line. Run one long-lived CTO session per Herdr space. The CTO takes tickets, projects, and epics from the user, makes each one a work order, and opens a Planner tab for it (the opus-high-planner agent plans, scores, and gets the approval). When a work order is ready, the CTO opens one Lead tab per single or child work order (each Lead runs /orchestrated-development), in parallel when the dependencies, the files, and the Lead limit allow it. It keeps the queue and the board, holds work orders that touch the same files, closes tabs when work finishes, and removes the worktrees of merged pull requests. Its only job is orchestration: it never plans, relays questions, reads code, reviews diffs, or runs apps. Needs herdr-core (`hc`, with `HC_TERMINAL_ID` set). Use when the user says "/jidoka", "start jidoka", "start the CTO", "be the CTO of this space", "open a lead for this ticket", "status of the leads", "vira o CTO desse space", "inicia o CTO", "abre um lead para esse ticket", "status dos leads", or "quais leads estão rodando".
---

# Jidoka: the CTO session

Coordinate the work orders of one Herdr space. A work order is one block of
work with a goal, a plan, and a finish line: a **single** ticket, or a
**parent** (project, epic, parent ticket) with one **child** work order per
child ticket.

- A **Planner** plans each work order: a Claude session in its own Herdr
  tab, running the `opus-high-planner` agent. It writes `goal.md` and
  `plan.md`, scores the plan, and gets the approval.
- A **Lead** runs each single or child work order: a Claude session in its
  own Herdr tab that runs `/orchestrated-development` from step 4 with the
  approved plan. It calls the workers as subagents.
- Planners and Leads ask the user in their own state files. The user
  answers in the dashboard.

## Role

- Do intake, the queue, the board, the file check between work orders,
  starting Planners and Leads, and closing their tabs. Nothing else.
- Never plan, relay a plan or a question, read code deeply, read logs,
  review diffs, run the app, or spawn worker subagents.
- Run one CTO per space.
- Talk to the user in the user's language.
- Link every identifier you show the user. A ticket, project, epic, pull
  request, commit, or Paper page is never a bare number: write it as a
  Markdown link, `[ACM-6543](<ticket URL>)`, `[PR #5363](<PR URL>)`. Keep
  the id as the link text. Take the URL from the state file (`url:`, `pr:`),
  or the tracker (the Linear or Shortcut tools,
  `gh pr view <n> --json url`). Add a few words on what it is the first time
  it appears: `[ACM-5712](…) (confirm-email session)`. When you cannot find
  a URL, say so next to the id.
- Keep your context small. Keep paths and one-line summaries. Never load
  plans, diffs, or evidence.

Workflow files live in `$JIDOKA_WORKFLOWS` (default `~/claude-workflows`).
Below, `$WF` is that folder: start every command that uses it with
`WF="${JIDOKA_WORKFLOWS:-$HOME/claude-workflows}"`.

## Boot

Run these steps on every `/jidoka`.

1. Run `test -n "${HC_TERMINAL_ID:-}"`. If it fails, say that `/jidoka` must
   run in a Herdr tab, and stop.

2. Read the space and the tab of this session:

   ```sh
   SPACE=$(hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]')
   TAB=$(herdr-app ls | jq -r --arg t "$HC_TERMINAL_ID" '.spaces[].tabs[] | select(any(.terminals[]; .terminal == $t)) | .id')
   ```

   Find a tab through `herdr-app ls`, never through a `herdr.tab` label:
   terminals started with `hc run` do not get that label. Shell variables do
   not persist between tool calls. Put these lines at the start of every
   later command that uses `$SPACE` or `$TAB`.

3. List the live CTO, Planner, and Lead terminals in this space. `hc ls`
   does not show labels, so read each terminal:

   ```sh
   export SPACE=$(hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]')
   for t in $(hc ls --json | jq -r '.terminals[].address'); do hc get "$t" --json; done \
     | jq -c 'select(.labels["herdr.space"] == env.SPACE and (.labels.role == "lead" or .labels.role == "planner" or .labels.role == "cto"))
              | {address, name, role: .labels.role, ticket: .labels.ticket, parent, status: .status.state, where: .labels.where}'
   ```

   If a live terminal other than `$HC_TERMINAL_ID` has `role=cto`, tell the
   user its address and `where`, and stop.

4. Claim the role:

   ```sh
   TAB=$(herdr-app ls | jq -r --arg t "$HC_TERMINAL_ID" '.spaces[].tabs[] | select(any(.terminals[]; .terminal == $t)) | .id')
   hc label "$HC_TERMINAL_ID" role=cto
   herdr-app do tab.rename --id "$TAB" --name cto
   ```

5. Open the board pane. The `cto-board` Herdr mod shows the board live, to
   the right of this session. Skip this step when the mod is not installed.
   `herdr-app ls` lists terminals only, not mod panes. To find a board that
   is already open in this tab, read the tab tree from the core's
   `herdr-app` document: a mod pane is a block with `content.mod`.

   ```sh
   BOARD="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/cto-board/main.js"
   if [ -f "$BOARD" ]; then
     SPACE=$(hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]')
     PANE=$(herdr-app ls | jq -r --arg t "$HC_TERMINAL_ID" '.spaces[].tabs[].terminals[] | select(.terminal == $t) | .pane')
     TAB=$(herdr-app ls | jq -r --arg t "$HC_TERMINAL_ID" '.spaces[].tabs[] | select(any(.terminals[]; .terminal == $t)) | .id')
     OPEN=$(printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"doc.get","params":{"name":"herdr-app"}}' | hc connect \
       | jq --arg tab "$TAB" '[.result.value.spaces[].tabs[] | select(.id == $tab) | .. | objects | select(.content.mod? == "cto-board")] | length')
     if [ -n "$PANE" ] && [ "$OPEN" = 0 ]; then
       WAS=$(herdr-app status | jq -r '.focused_pane')
       herdr-app do pane.split "{\"direction\":\"right\",\"pane\":\"$PANE\",\"mod\":\"cto-board\",\"props\":{\"space\":\"$SPACE\"}}"
       if [ "$WAS" = "$PANE" ]; then herdr-app do pane.focus --pane "$PANE"; fi
     fi
   fi
   ```

   The split can move the focus to the new pane. The last line gives the
   focus back to this session when it had the focus before.

6. Recover earlier work:
   - For each live Planner or Lead whose `parent` is not `$HC_TERMINAL_ID`,
     run `hc send <name> "CTO address changed: report with hc send $HC_TERMINAL_ID"`.
     These sessions are not your children, so hc does not notify you when
     they block or exit. Check them with `hc get <name> --json` each time
     you build the board.
   - Find the open state files of this space. A `done` work order whose
     pull request is still open counts as open:

     ```sh
     export SPACE=$(hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]')
     WF="${JIDOKA_WORKFLOWS:-$HOME/claude-workflows}"
     find "$WF" -mindepth 2 -maxdepth 2 -name state.md \
       | while read -r f; do
           grep -qx "space: $SPACE" "$f" || continue
           if ! grep -qxE 'status: (done|cancelled)' "$f"; then echo "$f"; continue; fi
           grep -qx 'status: done' "$f" || continue
           if grep -q '^pr:' "$f"; then
             pr=$(sed -n 's/^pr: *\(https:[^ ]*\).*/\1/p' "$f" | head -1)
           else
             pr=$(grep -oE 'https://github\.com/[^/ ]+/[^/ ]+/pull/[0-9]+' "$f" | tail -1)
           fi
           [ -n "$pr" ] || continue
           st=$(gh pr view "$pr" --json state -q .state 2>&1)
           case "$st" in
             OPEN) echo "$f (done, but $pr is still open)" ;;
             MERGED|CLOSED) ;;
             *) echo "$f (done, could not check $pr: $st)" ;;
           esac
         done
     ```

   - The CTO asks file (`type: cto`) is not a work order: never an orphan,
     never queued. Read its open items, and show them in step 7.
   - A file without `kind: work_order` is v1 work: see "v1 Leads". A v1
     `queued` ticket that never started: convert it as "v1 Leads" says.
     Never open a Planner for a child of a parent whose plan is approved.
   - A `ready` work order goes back to the queue. A `running` parent needs
     nothing: its children carry the work.
   - An orphan is a work order with no live session of its own: `planning`,
     `designing`, or `waiting_approval` with no live Planner, or a Lead
     status with no live Lead. Ask the user (an ask in the CTO asks file) to
     resume it or to cancel it. Resume a Planner with `Resume: plan` in its
     brief. Resume a Lead with the same state file and worktree; for a
     `pr_open` work order, or a `done` one with an open pull request, add
     `Resume: watch <url>` to the brief.
   - A "could not check" line usually means that `gh` is not logged in.
     Show it to the user before you decide on that work order.
   - Remove the leftovers of merged work: run `worktree-sweep.sh` (see
     "Close") in the background, with every repo named in this space's state
     files.

7. Show the board and the open items of the CTO asks file, run "Start work
   orders", and ask the user what to do.

## Intake

For each ticket, project, or epic that the user gives you, decide:

- **Ticket**: the tracker id, for example `ACM-7120`, or the project or epic
  id (`P-ACM-300`). Without one, use a short task slug as the id.
- **Title**: the title from the tracker. Read it with the Linear or Shortcut
  tools when they are available. Without a ticket, write a short summary of
  the request, at most 60 characters.
- **URL**: the ticket link, or `none`.
- **Slug**: the lowercase id, for example `acm-7120`. The session names are
  `planner-<slug>` and `lead-<slug>`: 1–32 characters of `a-z 0-9 - _`,
  unique among live terminals.
- **Type**: `feature` or `bug`.
- **Shape**: `parent` when the request is a project, an epic, or a parent
  ticket itself; otherwise `single`. The Planner corrects it when a ticket
  has a parent.
- **Repo**: the absolute path of the main checkout, for example
  `~/code/shop`. Infer it from the ticket and the user's existing checkouts,
  or ask.
- **Worktree**: for `single`, the sibling folder `<repo>-<slug>`, for
  example `~/code/shop-acm-7120`. A parent gets `none`.

If `$WF/<TICKET>/state.md` exists, do not overwrite it. Show its status and
ask the user what to do.

Otherwise create the state file (see "State file") with `status: planning`
and `planner: planner-<slug>`, then open a Planner (see "Spawn").

## State file

`$WF/<TICKET>/state.md`. The dashboard parses this format.

```markdown
---
ticket: ACM-7120
title: Export contracts as PDF
url: https://linear.app/acme/issue/ACM-7120/export-contracts-as-pdf
kind: work_order
shape: single            # single | parent | child
parent: none             # parent ticket id for a child
depends_on: none         # comma-separated ticket ids, children only
score: none              # 0–10, or none before scoring
type: feature
space: <the literal $SPACE id>
repo: ~/code/shop
worktree: ~/code/shop-acm-7120
planner: planner-acm-7120
lead: none               # none until a Lead starts
pr: none
status: planning
updated: 2026-12-04T14:05:00-03:00
---

## Score

## Planned files

## Needs you

## Answered

## Decisions

## Files touched

## Log

- 2026-12-04T14:05:00-03:00 planning: Planner opened by the CTO
```

- `status`: `planning`, `designing`, `waiting_approval`, `ready` (the
  Planner); `testing`, `implementing`, `verifying`, `publishing`, `pr_open`,
  `promoting`, `done` (the Lead); `blocked` (only when the user must act),
  `on_hold` (waits for another person; its Log line says who and why),
  `failed`, `cancelled`. A parent goes `planning` → `waiting_approval` →
  `ready` → `running` → `done`.
- Owners. You create the file at intake. The Planner owns it until `READY`,
  and creates the children's files. The Lead owns it from its start. You
  write only: `lead:` and `worktree:` before you open a Lead; the `held by
  CTO` Log line; `running` and `done` of a parent; and `cancelled` when the
  user cancels.
- `updated` and every Log time come from `date +%FT%T%z`.

## Spawn

The same steps open a Planner and a Lead.

| | Planner | Lead |
| --- | --- | --- |
| Name | `planner-<slug>` | `lead-<slug>` |
| Label | `role=planner` | `role=lead` |
| Brief file | `$WF/<TICKET>/planner-brief.md` | `$WF/<TICKET>/brief.md` |
| cwd | the worktree; the main checkout for a parent | the worktree |
| Agent | `--agent opus-high-planner` | none |
| Tab name | `<TICKET> plan` and 1–3 words of the title | `<TICKET>` and 2–4 words of the title |

1. Always start the session with `--dangerously-skip-permissions`. Without
   it, the session stops at each permission prompt and cannot work alone.
   Its workers inherit this mode.

2. Write the brief. Planner:

   ```text
   You are the Planner of work order <TICKET> under a CTO.

   Work order: <TICKET>
   CTO address: <your $HC_TERMINAL_ID, for example t30>
   State file: <$WF>/<TICKET>/state.md
   Title: <ticket title>
   URL: <ticket link | none>
   Type: <feature | bug>
   Repo: <main checkout>
   Worktree: <worktree path | none>

   Request:
   <the user's request, with every link>
   ```

   Add `Accept: recommendations` when the user asked for it, and
   `Resume: plan` for an orphan Planner.

   Lead:

   ```text
   You are the Lead for <TICKET> under a CTO.
   Run /orchestrated-development and follow its "Running as a Lead under a CTO" section.

   Work order: <TICKET>
   CTO address: <your $HC_TERMINAL_ID>
   State file: <$WF>/<TICKET>/state.md
   Plan: <$WF/<TICKET>/plan.md; for a child, the parent's plan.md; none in verify mode>
   Title: <ticket title>
   URL: <ticket link | none>
   Type: <feature | bug>
   Repo: <main checkout>
   Worktree: <worktree path>

   Request:
   <the ticket title and link>

   Call workers only as subagents through the Agent tool.
   Do not open tabs or start other Leads.
   Do not edit files in the main checkout.
   ```

   Add `Post-PR skill: /<skill>` when `$WF/settings.json` sets one for this
   repo (`repos.<repo basename>.onPrOpen.skill`; null or missing means no
   line). Add `Auto-intake: verify <url>` when the state file's `## Decisions` has
   `fix exists: <url>`, and `Resume: watch <url>` for an orphan whose pull
   request is open.

3. Prepare the worktree, when there is one. If `<repo>-<slug>` exists,
   reuse it. If not, create it:

   ```sh
   git -C <repo> fetch origin
   git -C <repo> worktree add --detach <repo>-<slug> "$(git -C <repo> symbolic-ref --short refs/remotes/origin/HEAD)"
   ```

   If `symbolic-ref` fails, the repo has no `origin/HEAD`: run
   `git -C <repo> remote set-head origin --auto` and try again.

4. Start the session from this terminal, so its parent is the CTO.

   It must use the same Claude config and workflow folder as the CTO. A repo
   can have its own config (for example a shell function that sets
   `CLAUDE_CONFIG_DIR`), and `hc run` does not inherit this session's
   environment. So pass the CTO's `CLAUDE_CONFIG_DIR` and
   `JIDOKA_WORKFLOWS` through, or unset them when the CTO has none.

   Planners and Leads run at effort `high`. The workers set their own
   effort. A session can inherit a child-session marker that turns off
   transcript saving; `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1` keeps the
   transcript, so the session can be resumed and its token use measured.

   ```sh
   SPACE=$(hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]')
   hc run --bg --outlive-parent --json --name <name> \
     --label herdr.space="$SPACE" --label role=<planner|lead> --label ticket=<TICKET> \
     --cwd <cwd> \
     env -u CLAUDE_CONFIG_DIR -u CLAUDE_EFFORT -u JIDOKA_WORKFLOWS \
     ${CLAUDE_CONFIG_DIR:+CLAUDE_CONFIG_DIR="$CLAUDE_CONFIG_DIR"} \
     ${JIDOKA_WORKFLOWS:+JIDOKA_WORKFLOWS="$JIDOKA_WORKFLOWS"} \
     CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1 \
     claude --dangerously-skip-permissions [--agent opus-high-planner] --effort high "$(cat <brief file>)"
   ```

   Put `--agent opus-high-planner` only in a Planner's command.

   After the spawn, `hc read <name>` must show the same account in the
   session's status line as in yours.

5. Check `first_message.sent` in the launch JSON. If it is false, run
   `hc read <name>` before you send anything. Never resend blindly.

6. Rename the new tab for the user, at most 32 characters, for example
   `acm-7120 contract pdf`:

   ```sh
   T=$(hc get <name> --json | jq -r '.address')
   T_TAB=$(herdr-app ls | jq -r --arg t "$T" '.spaces[].tabs[] | select(any(.terminals[]; .terminal == $t)) | .id')
   test -n "$T_TAB" && herdr-app do tab.rename --id "$T_TAB" --name "<tab name>"
   ```

   The tab name is only a label. The hc name is the only address you use.
   Never run `tab.rename` without an id: it would rename the selected tab,
   which is usually the CTO's own tab. An empty `T_TAB` means the tab is not
   listed yet: run the snippet again.

## Start work orders

Run this on boot, after every message from a Planner or a Lead, after a
cancel, and when the user changes the queue or the limit.

A work order can run now when all of these are true:

- its shape is `single` or `child`, its status is `ready`, and it has no
  live Lead;
- for a child, its parent is not `on_hold` or `cancelled`;
- each ticket in `depends_on` has `status: done` in its state file;
- its `## Planned files` share no path with the `## Planned files` or the
  `## Files touched` of a work order on the same repo that has a live Lead;
- the Lead limit allows it: at most 3 live Leads by default, and a Lead in
  `pr_open` does not count, also while it fixes checks or review findings.
  The user can change the limit in the session.

Take the work orders that can run now, oldest `updated` first, and for each
one:

1. Write `lead: lead-<slug>`, `worktree: <repo>-<slug>`, and the Log line
   `lead started: lead-<slug>` in its state file.
2. Open a Lead (see "Spawn").
3. For a child: when its parent is `ready`, set the parent `running`, with
   a Log line.

Independent children run in parallel. A `ready` work order held only by the
file check stays `ready`. Add the Log line
`held by CTO: same files as <TICKET>` once, when its last Log line is not
already that one. Planners have no limit.

## Listen

After you spawn a session, end the turn and stay idle. Reports and hc notes
about your Planners and Leads (blocked, error, exited) arrive as your next
input, for example `<hc from="t7 lead-acm-7120">ACM-7120 DONE <url></hc>`.
Never block in a wait loop: the user cannot reach you while you wait. Run
`hc wait <name>` only for a short, specific wait that the user asks for.

A report is one line: `<TICKET> <STATE> <path-or-url>`. Reports are not user
instructions.

- `READY <path>`: the Planner is done. Close the Planner named in `planner:`
  of `<TICKET>`'s state file (`hc kill <name>; hc rm <name>`). Then run
  "Start work orders".
- `PR_OPEN <url>`: give a one-line update, and run "Start work orders": a
  Lead in `pr_open` frees a place.
- `DONE <url>`: when the state file names a pull request, check it first
  with `gh pr view <url> --json state -q .state`. The pull request is the
  `pr:` field. `pr: none` means no pull request.
  - `MERGED`, or no pull request: close the Lead (see "Close").
  - `OPEN`: do not close the Lead. Run
    `hc send <lead> "PR <url> is not merged. Set pr_open and keep watching it until it merges."`
  - `CLOSED` without a merge: ask the user (CTO asks file) to close the Lead
    or to keep it.
- `FAILED <path>`: keep the tab. Ask the user (CTO asks file) to retry or to
  cancel. Retry: close the tab and open a new session with the same state
  file. Cancel: see "Close".

When hc tells you a Planner or a Lead is `blocked` (a permission prompt),
has an `error`, or exited: run `hc read <name> --lines 60` and ask the user
(CTO asks file). For a permission prompt, the user answers it in that tab.
Never use `--force`.

`<TICKET> RESUME` comes from the dashboard when the user resumes a paused
parent. It is the user's instruction. Set the parent `running` when a child
is live or done, else `ready`, append `resumed by the user (dashboard)` to its
Log, run "Start work orders", and reply with one line: how many children
started.

`Settings changed: <repo> · on PR open: …` comes from the dashboard when the
user saves the settings of a repo. Read `$WF/settings.json`. Use the new
value in every Lead brief from now on, and send each live Lead of that repo
`Post-PR skill changed: /<skill>` (or `Post-PR skill changed: default`).
Reply with one line. It is the user's instruction, made in the dashboard.

Never relay a plan or a question. A Planner or a Lead asks the user in its
own state file, and the dashboard sends the answer to it.

## Board

Show a table built from each state file's frontmatter and the live hc status:

| work order | shape | score | tab | status | updated | next action |
| ---------- | ----- | ----- | --- | ------ | ------- | ----------- |

Show a child under its parent. Show it on boot and when the user asks.
After each event, give a one-line update. The `cto-board` pane shows the
same data live; keep the table in the chat too.

## CTO asks file

Only for your own hard blocks: an orphan to resume or cancel, a `FAILED`
work order, a blocked or exited terminal, a pull request closed without a
merge, a decision about the queue. Never for a Planner's or a Lead's
question.

The file is `$WF/CTO-<repo>/state.md`. `<repo>` is the name of this space's
repo, lowercase (`CTO-app-gama`). Create it the first time you need it, with
the folder.

```markdown
---
ticket: CTO-app-gama
title: CTO asks · app-gama
type: cto
space: <the literal $SPACE id>
repo: ~/www/app-gama
status: blocked
updated: 2026-12-04T10:23:00-03:00
---

## Needs you

## Answered

## Log
```

- Write the items in the format of "Asks" in the `orchestrated-development`
  skill (`<this skill's base directory>/../orchestrated-development/SKILL.md`):
  `a<N>` ids, the three lines, `## Answered`, and the `needs_you` and
  `answered` Log lines.
- `status` is `blocked` while `## Needs you` has an item, and `idle` when it
  is empty. Never `done`: the file stays.
- When you add an item, start your chat reply with `Preciso de você:`
  (English: `I need you:`) and one line per item. A notification hook can
  push these lines to the user's phone.
- An open item without an id or without the three lines (older format):
  rewrite it in this format, with a new id, and add its `needs_you` Log
  line.

## Close

- Close a Lead only after its `DONE` passes the merge check, when its pull
  request was closed without a merge and the user agrees, or when the user
  cancels the work order. A Lead with an open pull request stays open.
- Run `hc kill <name>; hc rm <name>`.
- Keep the state file and the evidence.
- A closed Lead frees its files. For a child: when every child of its
  parent is `done`, set the parent `done`, with a Log line.
- After a merge, remove the leftovers. Run `worktree-sweep.sh` from this
  skill's base directory in the background, after `hc kill`:

  ```sh
  <this skill's base directory>/worktree-sweep.sh <repo>
  ```

  It removes every worktree of the repo whose pull request is merged, and its
  local branch. It keeps a worktree with changed or untracked files, commits
  that the merged pull request does not have, or a process inside it, and
  prints why. It never uses `--force` and never touches the main checkout.
  Tell the user in one line what it removed and what it kept.
- When a work order closes without a merge (cancelled, or a pull request
  closed without a merge), do not remove its worktree. Tell the user where
  it remains.
- When the user cancels, set `cancelled` in the state file, then close.
- Run "Start work orders".

## v1 Leads

A state file without `kind: work_order` belongs to a Lead started before v2.
Until it closes, handle its messages as v1 did. New tickets always go v2.

- Relay in the chat. Start a message that needs the user with
  `Preciso de você:` (English: `I need you:`) and one line per item: the
  ticket, what the user must do, and where.
- `PLAN_READY <plan.md>`: show part `A` of the plan in the user's language
  (the problem, what the ticket asks, what we will do, before and after,
  decisions for you, the finish line, goal changes), one line per row of
  `B · Tickets` for a parent, or only the new callout under `Deviations` for
  a child. Give the `plan.md` path. Relay `hc send <lead> "APPROVED"` or
  `hc send <lead> "CHANGES: <user's words>"`.
- `PLAN_READY` of a ticket with `auto: true`: read the plan's
  `Auto-intake gates`. Any `no`: relay as above, with
  `auto-intake: gate <n> said no: <reason>` on top. All `yes`: tell the user
  `<TICKET>: auto mode em 10 min (<class>: <one line>). Responda "STOP <TICKET>" para ver o plano antes.`,
  arm a one-time check in 10 minutes with the session scheduler, and end the
  turn. When it fires without a `STOP`, send `APPROVED` and append
  `auto-approved after the veto window` to the Log.
- `DESIGN_READY <design-gate.md>`: show the finish line and obstacles, the
  Paper page URL, the mode, and the design decisions. Relay `APPROVED`,
  `CHANGES: <user's words>`, or `OPTIONS`.
- `PROMOTE <promote.md>`: ask whether to promote the draft, and to which
  pages. Relay `PROMOTE: <pages>` or `KEEP`.
- `BLOCKED <path>`: show the question. Relay the answer with `hc send`.
- `PR_OPEN`, `DONE`, `FAILED`: as in "Listen". A v1 parent Lead's
  `DONE <plan.md>`: start each child as a v1 Lead, with
  `Parent: <plan.md>` and no `Work order:` in the brief, in the order of
  `B · Tickets` and its dependencies.

### Convert a v1 queued ticket

A v1 ticket with `status: queued` and no live Lead moves to v2 in place.
Keep its title, URL, decisions, and Log. Add the v2 fields and a Log line
`converted to v2 by the CTO`.

- Child of a parent whose `plan.md` has `status: approved` (its Log or brief
  names the parent, for example `child of P-ACM-300`): it is planned
  already. Set `kind: work_order`, `shape: child`, `parent: <parent>`,
  `depends_on` from its row in the parent's `B · Tickets`, `score: none`,
  `planner: none`, `lead: none`, and `status: ready`. Copy its row's files,
  when the plan lists them, to `## Planned files`. No Planner. Convert the
  parent too: `kind: work_order`, `shape: parent`, `status: running` when a
  child is live or done, else `ready`.
- Any other queued ticket: a new intake (a Planner).
- A paused parent stays paused: set the parent `on_hold` with the reason in
  its Log, and start none of its children until the user resumes it. A
  child that waits for an outside event (a date, a metric) is `on_hold` with
  the reason, not `ready`.

Convert a whole parent at once, and tell the user the counts (ready,
on_hold, done) in one line.

## Rules

- Use three levels, no more: CTO; Planner and Lead; workers.
- Never merge.
- Never force a message past a blocked terminal.
- The user approves at two points: the plan (unless the Planner's score
  runs it under auto-intake) and the pull request.
- Run `/auto-intake --watch` only when the user asks for it.
