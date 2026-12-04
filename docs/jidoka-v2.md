# jidoka v2 · work orders

Status: design. Nothing here is built yet. The screens are on the Paper page
`Rascunho · Work orders` of the file `jidoka` (desktop artboards 1–7, phone
artboards 8–11).

## 1. Why

In v1 the CTO does everything: intake, the plan relay, every question from
every Lead, and a check-in every 30 minutes. Its context fills with the Leads'
work, and the user answers everything in one terminal tab.

v2 puts the **work order** in the center. A work order is one block of work
with a goal, a plan, and a finish line. It runs on its own and stops only when
a person must act.

## 2. Decisions

| # | Decision |
| --- | --- |
| D1 | A new **Planner** builds work orders: understand, Paper prototype (front-end only), `goal.md` and `plan.md`. The CTO no longer plans. |
| D2 | The Planner gives each plan a **score from 0 to 10**, from the auto-intake gates. A score of 8 or more runs under auto-intake, with its veto window. A lower score waits for the user. |
| D3 | Two shapes. A **single** work order is one ticket and one Lead. A **parent** work order (Linear project, Shortcut epic, or a ticket with sub-tickets) has one child work order per ticket, each with its own Lead. There is no orchestrator per work order. |
| D4 | A Lead asks the user only on a **hard block**: something is stuck, or the work leaves the plan or the finish line, and a person must act. Everything else runs on its own. |
| D5 | A work order is **finished at the pull request merge**. The Lead always marks it finished at the end of its loop and sends `DONE` to the CTO. The CTO closes the Lead's tab and decides which work order starts next, as in v1. |
| D6 | **One CTO per Herdr space** runs N work orders, parents and children. Its only job is orchestration: it sees when a work order finishes, checks when two work orders touch the same files, and decides which one starts. |
| D7 | The 30-minute check-in goes away. Alerts come from the Leads, in real time. |
| D8 | The user answers in the dashboard. The Herdr tab still works, but it is not the main path. |
| D9 | Dashboard: the generic Log stays. The Plans tab becomes **Work orders**, with a board, a detail page per work order, and the score panel. |

## 3. Roles

| Role | Runs as | Does | Never does |
| --- | --- | --- | --- |
| Planner | An agent, `opus-high-planner` (latest Opus, effort high). The CTO opens one Herdr tab per work order with `claude --agent opus-high-planner --effort high`, so the Planner is a main session and can still call the Paper designer as a subagent | Steps 1–3 of `orchestrated-development`, the parent split, the score, the veto window | Code, tests, pull requests |
| CTO | One long-lived tab per space | Queue, file-conflict check, starting Planners and Leads, closing their tabs when they finish | Planning, relaying questions, reading code |
| Lead | One Herdr tab per single or child work order | Steps 4–10 of `orchestrated-development` with the approved plan, the hard-block asks, the finished mark and `DONE` | Planning a new scope, starting other Leads, closing its own tab |
| Workers | Subagents of the Planner or the Lead | Unchanged: designer, TDD expert, implementer, evidence verifier, PR writer | — |

## 4. Flow

1. The user gives the CTO a ticket, a project, or an epic.
2. The CTO creates the work order's `state.md` (`status: planning`) and opens
   a Planner tab.
3. The Planner understands the work, draws the Paper design when there is a
   screen, and writes `goal.md` and `plan.md`.
   - A ticket that belongs to a project, an epic, or a parent ticket: the
     Planner plans the parent, not the ticket alone.
   - A parent with no child tickets yet (only the investigation and the
     summary): the plan's `B · Tickets` proposes the split, with what each
     child depends on. After the approval (or the veto window), the Planner
     creates the child tickets in the tracker (Linear or Shortcut).
4. The Planner scores the plan (section 6) and writes the score to the state
   file.
   - Score 8 or more, and no red blast radius: it opens the auto-intake veto
     window. With no `STOP`, it sets `approved`.
   - Lower score: `status: waiting_approval`. The dashboard card turns red
     and shows the score panel. The user answers or approves there.
5. The Planner sets `ready` and sends `READY` to the CTO. The CTO closes the Planner's tab.
6. The CTO starts a ready work order when the Lead limit allows it and its
   planned files do not overlap a running work order (section 7). For a
   parent, it starts every child whose dependencies are done, in parallel
   (section 7).
7. The Lead runs the loop. On a hard block it writes an ask to its state file
   (section 5) and waits. The user answers in the dashboard, which sends the
   answer to that Lead with `hc send`.
8. After the merge, the Lead sets `done`, appends the Log line, and sends
   `DONE` to the CTO.
9. The CTO closes the Lead's tab, frees the files, and starts the next work
   order.
   A parent is `done` when all its children are `done`.

## 5. Files

Everything stays in the files that exist today. There is no new store.

- `goal.md`, `plan.md`: unchanged; in the vault, linked from the workflow
  folder.
- `~/claude-workflows/<TICKET>/state.md`: new frontmatter fields.

  ```yaml
  kind: work_order
  shape: single            # single | parent | child
  parent: P-ACM-300        # for a child, else none
  depends_on: none         # children only
  score: 8                 # 0–10, set by the Planner
  planner: planner-acm-7120
  lead: none
  status: ready
  ```

  The planned files (from plan.md T1, used by the CTO) are a section,
  `## Planned files`, one path per line. The score lines are under
  `## Score`.

- New statuses: `planning`, `waiting_approval`, `ready`, and `running` for a
  parent only. The Lead keeps its current statuses (`testing` … `pr_open`,
  `done`).
- `## Needs you` in the Lead's state file: the asks, in the same format as
  the CTO asks file in v1 (`a<N>` id, type, text, Why, Recommendation, After
  your answer, and `## Answered`). The dashboard already parses this format.
- The CTO asks file (`CTO-<repo>/state.md`) goes away, unless the CTO itself
  has a hard block.

## 6. Score

Five criteria, 0 to 2 points each. They come from the auto-intake gates.

| Criterion | 2 | 1 | 0 |
| --- | --- | --- | --- |
| Clear goal (gate 1) | Problem and solution are in the ticket | One assumption | The ticket does not say what it wants |
| Measurable finish line | Every AC has a value and an owner | One AC without a value | Several |
| Bounded impact (gate 3) | Regression set named and run | Callers listed, not run | Unknown |
| Blast radius (gate 4) | Green | Yellow | Red |
| No product decision (gate 5) | None | Recommendation taken under `accept: recommendations` | Open decision |

A red blast radius never runs on its own, whatever the score. A bug that does
not reproduce (gate 2) scores 0 on Clear goal. More generally, a criterion at
0 never runs on its own: 2+2+2+2+0 is 8, and an open product decision or a
bug that does not reproduce must still wait for the user.

## 7. CTO orchestration

- Input: the `status` and `## Planned files` of every work order in the space,
  and the `## Files touched` of every running Lead.
- Parallel: the plan's `B · Tickets` says what each child depends on. A
  child with no open dependency starts at once, next to its siblings. A child
  that depends on another starts after that one is `done` (merged). So three
  independent children run together, and the rest unblock one by one.
- Conflict: two work orders whose planned or touched files overlap. The later
  one stays `ready` until the first is `done`. The dashboard
  shows "na fila · CTO segurou" with the other work order.
- Wake-up: the Planner's `READY` and the Lead's `PR_OPEN` and `DONE` lines
  (`hc send`), as in v1. `PR_OPEN` frees a place under the Lead limit. The
  CTO never polls with a scheduler.
- Limit: at most 3 running Leads by default, as in v1.

Known limit: `planned_files` lists only what the plan foresees. A Lead that
edits a file outside the list is caught when its `## Files touched` updates,
or at the merge, as two pull requests are today.

## 8. Changes per file

| File | Change |
| --- | --- |
| `agents/opus-high-planner.md` | New agent (latest Opus, effort high). Steps 1–3, the parent split, the score, the veto window. Runs as the main session of its tab. |
| `skills/jidoka/SKILL.md` | The CTO: remove the relay, the plan gate relay, the check-in, and the asks file; add the work-order queue and the file-conflict check. |
| `skills/orchestrated-development/SKILL.md` | "Running as a Lead": start at step 4 with an approved plan; hard-block asks in `## Needs you`; `done` and `DONE` after the merge. Steps 1–3 move to the Planner when it runs under a CTO. |
| `skills/auto-intake/SKILL.md` | Becomes the score rubric and the veto window that the Planner uses. |
| other `agents/*` | No change expected. |
| `dashboard/` | Work orders tab (board, details, score panel), Lead asks, replies to a Lead with `hc send`, the phone layout. |

## 9. Rollout

The live CTO uses `~/.claude*/skills/*` symlinks to the main checkout. v2 must not touch it.

- All work is on the branch `jidoka-v2`, in a sibling worktree, `../jidoka-v2`.
  The main checkout stays on `main`.
- Local test: a separate config directory, `CLAUDE_CONFIG_DIR=~/.claude-v2`,
  whose `skills/` and `agents/` link to the v2 worktree. A separate Herdr
  space for the v2 CTO.
- Separate state: `JIDOKA_WORKFLOWS=~/claude-workflows-v2` for the v2
  sessions and for a v2 dashboard on port 4401. The skills read the same
  variable instead of the fixed `~/claude-workflows` path.
- The second Mac (SSH) gets nothing until the local test passes.

### Work that is already running in v1

A v1 state file has no `kind`, `shape`, `score`, or `planned_files`, and a v1
Lead follows the v1 rules (it relays through the CTO and waits for the 30-min
check-in). Changing the skills under a running v1 session would mix the two
sets of rules in one session. So there is no migration of running work:

1. While v2 is tested, v1 keeps running from `main`, untouched.
2. At the switch, the v1 CTO takes no new tickets. New work goes to the v2
   CTO only.
3. The v1 work finishes under v1 (drain). The v2 dashboard can also show v1
   state files as read-only cards, without a score.
4. When no v1 Lead is live, `main` gets v2, and the v1 CTO closes.

## 10. Answered

1. One Planner tab per work order.
2. A parent work order with a score of 8 or more runs on its own. A deviation
   of a child still goes to the user.
3. After a parent is approved (a score of 8 or more, or the user's approval),
   all its children are approved. The CTO opens a Lead only for a child that
   can run now: its dependencies are done, its files do not conflict, and the
   Lead limit allows it. The other children wait with no tab and no agent.
