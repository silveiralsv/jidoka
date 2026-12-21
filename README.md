# jidoka

![jidoka](./assets/jidoka.png)

> **自働化 — automation with a human touch.** Agents do the work. They stop at the first abnormality and call a human. You approve the plan and the pull request of every work order, and the design of front-end work.

A Claude Code workflow for shipping work with a team of agents. A Planner session plans each work order. A Lead session builds each ticket. Five subagent workers draw the design and write the tests, the code, the evidence and the pull request. A local dashboard shows it all, and a scheduler with no model opens and closes the sessions.

Install it with [INSTALL.md](./INSTALL.md). The technical overview is in [docs/architecture.md](./docs/architecture.md).

## Why the name

Jidoka is one of the two pillars of the [Toyota Production System](https://en.wikipedia.org/wiki/Toyota_Production_System), next to Just-in-Time. It starts with Sakichi Toyoda's automatic loom, which stopped by itself when a thread broke. Because the machine stopped on a defect instead of producing bad cloth, one operator could watch many looms. Taiichi Ohno later made the idea a rule of the whole line: a machine or a worker that sees a problem stops the line and calls for help.

This repository applies the same idea to software. It is a small homage to the people on the Toyota line, and it has no affiliation with Toyota.

| Toyota Production System | In this workflow |
| --- | --- |
| **Jidoka**: the machine stops on a defect and calls a human. | A Lead stops at a failed check or a blocker, writes an ask, and waits for you. |
| **Andon**: the cord or board that signals for help. | The dashboard shows every work order, its stage, and what needs you. |
| **Genchi genbutsu**: go and see for yourself. | The evidence verifier runs the app and captures screenshots and logs. A green test run alone is not proof. |
| **Poka-yoke**: mistake-proofing. | Tests come before the code, the implementer may not edit them, and the auto-intake gates keep risky plans with you. |

## Work orders

A work order is one ticket. Every ticket is the same kind of work order, with the same queue rules: priority, `depends_on`, the board's places, and the account's limit.

A project (a Linear project, a Shortcut epic, or a parent ticket) is not a work order. It is a **plan record**: an approved `goal.md` and `plan.md`, and a state file with `kind: plan`. You write the project's plan outside jidoka, with any model, and register it with the [`register-plan`](./skills/register-plan/SKILL.md) skill. Registering is approving. jidoka never plans a project.

- A ticket of a registered plan has `plan: <PLAN>`. It gets no Planner: its Lead runs the project's plan, and the plan's `B · Tickets` table says which criteria each ticket closes.
- A ticket with no project has `plan: none`. A Planner writes its own `goal.md` (the finish line) and `plan.md`.
- A ticket whose project has no plan record waits, and the Tasks page shows "the project has no plan". Register the plan, or choose "plan only this ticket" to give it a Planner of its own.

Each work order and each plan record has a state file, `<workflows>/<ID>/state.md` (`<workflows>` is `~/claude-workflows` by default). The state file is the only signal: the sessions write it, and the dashboard and the scheduler read it.

You pause, stop and resume each ticket on its own. A paused ticket never starts and takes no place. Pausing a ticket whose Lead runs stops that Lead: it writes where it stopped in the Log, and its tab closes. When you resume, a new Lead goes on from that note and the worktree.

### The board is the status

The status of a ticket is its column on the tracker board (Linear, Shortcut). jidoka reads it from the tracker, and each board has its own columns. jidoka has no status of its own. What jidoka does with a ticket is the **stage** of its work order:

| Stage | What it means |
| --- | --- |
| **plan** | The Planner works on the plan. |
| **review** | The plan waits for your approval. |
| **execute** | The work is ready to run, or a Lead runs it: tests first, the implementation, the review, the evidence. |
| **pr** | The pull request is open, and the Lead follows it. |
| **merge** | The pull request is approved, and the merge is in progress. |

Marks say what holds a work order at its stage: `queued`, `paused`, `needs_you`, `waits_other`, `project_without_plan`.

The board always wins. A ticket that reaches a done column ends its work order as done. A ticket that is canceled, archived, or given to another person ends it as cancelled. A ticket that a person moves back to a backlog or todo column pauses its work order. To reopen ended work, move the ticket back on the board, then plan or resume it.

With the switch "Jidoka moves the board" on for a board (Configurações), the scheduler also moves the ticket: to the in-progress column when the Lead starts, to the review column when the pull request opens, and to the column after review when it merges. It only moves forward, and it never undoes a move that a person made. The Planner and the Lead never move a ticket. Details: [docs/architecture.md](./docs/architecture.md#5-board-lifecycle).

## How it works

```mermaid
flowchart LR
  you([You]) -->|link| plan[Planner]
  plan -->|goal.md, plan.md, score| you
  you -->|approve| sched[Scheduler]
  sched -->|one tab per ticket| lead[Lead]
  lead --> tdd[tdd-expert] --> impl[implementer] --> verify[evidence-verifier] --> pr[pr-writer]
```

1. **Plan.** On the Tasks page, paste the link of a ticket. Pick the client, the model and the effort. A project or an epic link is refused: register its plan with `register-plan`. jidoka writes the state file, opens a Herdr space `<client> · <subject>`, and starts the Planner in its `plano` tab, on the client's account.
2. **The Planner** (`opus-high-planner`) runs steps 1–3 of `orchestrated-development`. It reads the work, writes `goal.md`, draws the screen in Paper for front-end work, and writes `plan.md`. Then it scores the plan from 0 to 10.
3. **You approve.** The work order page shows the goal, the plan and the score. "Aprovar e executar" approves the plan. You can also ask for changes. When the plan splits the ticket into several tickets, the Planner creates them, and the ticket becomes their plan record. One approval covers every ticket of the split.
4. **The scheduler** starts one Lead per ready ticket, highest priority first, in a tab `<TICKET> <short title>` of the work order's space. Tickets run in parallel when nothing blocks them, up to the client's limit.
5. **The Lead** runs steps 4–10 of `orchestrated-development`: tests first, the implementation, the review, the evidence and the pull request. It settles by itself what the plan already answers, and takes the option closest to the plan. On a hard block it writes an ask in its state file and waits. You answer on the work order page.
6. **You approve the pull request.** After the merge, the Lead sets `done`. The scheduler closes its tab and removes the merged worktree.

### The line

`orchestrated-development` is the line:

1. **Understand, no code.** For a bug, `opus-xhigh-evidence-verifier` first reproduces it twice.
2. **The finish line** in `goal.md`: requirements (`RF`, `RNF`), acceptance criteria (`AC`, each with what is measured, the passing value, and who proves it), and obstacles (out of scope, forbidden approach, forbidden area).
3. **The design** (front-end only). `opus-medium-paper-designer` draws a before × after on a new draft page of the Paper file named like the repository.
4. **The plan**: a summary for you, then the technical plan `T1`–`T8`.
5. `opus-xhigh-tdd-expert` writes the tests first: tests that pass for the code the plan changes, and tests that fail for each criterion.
6. `opus-xhigh-implementer` implements the plan until those tests pass. It may not edit them.
7. The Lead reviews the diff and sends fixes back to the implementer.
8. `opus-xhigh-evidence-verifier` runs the tests and the app, measures each criterion, and captures screenshot and log evidence.
9. `sonnet-pr-writer` creates the branch, the commit and the pull request.

Steps 1–4 belong to the Planner. Steps 5–9 belong to the Lead. Evidence goes to `<workflows>/<TICKET>/evidences`, outside every repository.

After the pull request opens, the Lead runs the skill saved for its client in Configurações, or waits with [`pr-watch.sh`](./skills/orchestrated-development/pr-watch.sh). That script is read-only and wakes the Lead only when the pull request changes.

### Goal and plan in Obsidian

With `JIDOKA_VAULT` set to an Obsidian vault, the Planner writes `goal.md` and `plan.md` there, in `<repo>/Tickets/<TICKET>-<title>/`. `register-plan` writes a project's plan in `<repo>/Projects/<title>/`. Both link them from the work order's folder. `JIDOKA_LANGUAGE` (`en` or `pt-BR`) sets the language of their headings. Templates: [`templates/`](./skills/orchestrated-development/templates/).

### Auto-intake

Turn on auto intake for a client in Configurações. Every 15 minutes, the scheduler takes the Todo tickets assigned to the user of that client's Linear token and opens a Planner for each (at most 3 per pass). A ticket whose project (a parent ticket, a Linear project or a Shortcut epic) has a registered plan opens no Planner and gets no score: it is written `ready` with `plan:`, and joins the queue like every ticket. A ticket whose project has no plan record opens no Planner either: it waits until you register the plan.

The Planner checks the [`auto-intake`](./skills/auto-intake/SKILL.md) gates and scores the plan. A plan with a score of 8 or more and no criterion at 0 runs without your approval, after a 10-minute veto window. A lower score waits for you. A plan that you start with "Planejar" always waits for you. You still approve every pull request.

## The dashboard

[`dashboard/`](./dashboard) is a local web app (Next.js), in English and Brazilian Portuguese. It refreshes itself every 10 seconds, and every page works on a phone.

| Page | What it shows |
| --- | --- |
| **Overview** | The home page: the KPIs, one bar per board with its own columns, the count of work orders per stage, the work orders done per day for 14 days, and what jidoka moved on the board today. |
| **Tasks** | One flat list of the tickets by priority, with no project rows. Each row has a chip with its plan; a filter per plan shows its done and total tickets. Also the board column, the stage and the marks of each row, what needs you, "Planejar", and the notice "the project has no plan" with its waiting tickets. With one board picked, the rows are grouped by the board's columns. Pause, stop and resume one ticket, or the tickets you select. A ticket page shows `goal.md`, `plan.md` (the project's for a ticket of a plan), the Paper link and the chats, with the controls to approve, stop, pause, resume and answer. |
| **Chats** | The Claude sessions in Herdr, by account: the messages (from the transcript), the context use, a box to send a message, and a new chat. Select text in a goal or a plan to quote it in a message. |
| **Custos** | The list-price cost of the transcripts, by agent, space, skill, model and ticket. It is an estimate, not your bill. |
| **Configurações** | Per client: the repositories, the Linear token, auto intake, the chats in parallel, and the skill a Lead runs when its pull request opens. A board can name its GitHub organizations and the folder of their checkouts: the Planner then picks the repository of each ticket. Also the owner's tailnet devices. |
| **Notificações** | The scheduler's alarms first (a session or a work order that stopped with no known reason for 30 minutes), then the Linear notifications of each client, and its Todo tickets that have no work order yet, with "Planejar". |

The sidebar shows the week limit of each account. These numbers come from the status line tap, `bin/jidoka-statusline.mjs`.

### Accounts and clients

jidoka reads the accounts from the machine. Each `~/.claude*` folder with a `projects/` folder is one account: `~/.claude-acme` is `claude-acme`. There is nothing to register. A client is an account. The client of a repository comes from the history of its sessions, and you can change it in Configurações.

### Security

- The server listens only on `127.0.0.1:4400`. To use it from your phone, publish it on your tailnet with `tailscale serve`.
- Each action that writes checks the identity first. Only the owner's Tailscale login (`JIDOKA_DASHBOARD_OWNER`), or a local request with no Tailscale header, may write. Anyone else sees the pages read only.
- The dashboard and the scheduler never call a model. They read files and run `hc`, `herdr-app`, `gh`, `git` and `tailscale`.
- jidoka writes to a tracker only to move a ticket to a column, and only for a board with "Jidoka moves the board" on.
- The Linear tokens stay in `~/.config/jidoka/secrets.json` (mode 600), outside the repository. A screen shows only their last 4 characters, and no log line holds one.

## The scheduler

[`dashboard/runner/`](./dashboard/runner) is a Node process with no model. It reads the state files and the live sessions. Then it:

- reads the board first: it ends or pauses the work orders that the board decided, and, for a board with "Jidoka moves the board" on, moves each ticket to the column of its stage;
- starts a Lead for each ready ticket that is not paused and whose dependencies are done, highest priority first, within the client's limit and the account's week limit; a ticket whose `plan:` has no plan record waits;
- sends `PAUSE` to the Lead of a ticket that you paused, and closes its tab when the Lead wrote its note (or after 5 minutes);
- closes the Planner's tab when the plan is finished, and the Lead's tab when its pull request is merged;
- removes the worktrees of merged pull requests, but never one with changes or a running process;
- runs the auto-intake watch;
- records its alarms in `.runner/alarms.json` for the dashboard.

It runs as a LaunchAgent. See [dashboard/runner/README.md](./dashboard/runner/README.md).

### The line from a shell

`pnpm --silent jidoka status`, run in `dashboard/`, prints the line: one header per board, then the board column, the stage, the marks and the age of each ticket with a live work order. `show`, `pause`, `resume`, `plan`, `close` and `requeue` read and operate one ticket. The CLI reads the same data as the dashboard and calls no model. It never approves a plan and never answers an ask. The [`jidoka`](./skills/jidoka/SKILL.md) skill tells a model how to read the line with it, how to tell what is stuck, and how to report it.

## What changed from v2

- There is no CTO session. The scheduler does its mechanical work, and you approve and answer in the dashboard.
- The Planner and the Lead send no message to another session. They only write the state file.
- There is one Herdr space per work order, not one per repository.
- The v2 `/jidoka` coordinator skill and the `cto-board` Herdr mod are gone. Today's `jidoka` skill is a different one: it reads and operates the line, and starts no Lead. The worktree sweep moved to `dashboard/runner/worktree-sweep.sh`, and the state file parser moved to `dashboard/lib/state-parse.ts`.
- The v2 Overview, PRs, Log and Plans pages are gone. Work orders, Chats and Notificações replace them. Today's Overview page is new. The settings are per client.
- The state file format did not change from v2.

### Migrating from parents and children

An earlier version had parent work orders and child tickets (`shape:` and `parent:` in the state files). Migrate them once: stop the scheduler, then in `dashboard/` run `pnpm migrate-plans --dry-run`, read its changes, and run `pnpm migrate-plans`. It keeps a copy `state.md.bak-…` beside each file it changes, and a second run changes nothing. Then start the scheduler. Details: [docs/architecture.md](./docs/architecture.md#migrating-from-parents-and-children).

## Contents

```text
agents/
  opus-high-planner.md              the Planner: goal, design, plan and score (latest Opus, effort high)
  opus-medium-paper-designer.md     the design in Paper, before any code (latest Opus, effort medium)
  opus-xhigh-tdd-expert.md          tests first, and only tests (latest Opus, effort medium; the name is historical)
  opus-xhigh-implementer.md         the only write-heavy worker (latest Opus, effort medium; the name is historical)
  opus-xhigh-evidence-verifier.md   runs the app, captures evidence, never edits source (latest Opus, effort medium; the name is historical)
  sonnet-pr-writer.md               branch, commit, push, pull request (Sonnet, effort medium)
skills/
  orchestrated-development/         the line, for the Planner and the Lead
  auto-intake/                      the score rubric and the veto window
  register-plan/                    registers a project's plan, written outside jidoka, as approved
  jidoka/                           reads, monitors and operates the line with the `pnpm jidoka` CLI
  ste-explain/                      explanations in ASD-STE100 Simplified Technical English
bin/
  jidoka-statusline.mjs             the status line tap: the context and the limits of each session
  jidoka-secret.mjs                 gives a session its client's Linear token
dashboard/                          the web app (Next.js) and the scheduler (runner/)
docs/architecture.md                the technical overview
INSTALL.md
```

The primary model is whatever the Claude Code session runs. Each agent sets its own model and reasoning effort in its frontmatter. Leads run at effort `high`. The agent names keep `xhigh` so that running sessions keep working.

## Requirements

- [Claude Code](https://code.claude.com/docs), with one config folder per account.
- Node.js 22 and pnpm, for the dashboard and the scheduler.
- herdr-core (`hc`) and the Herdr app (`herdr-app`). Each session runs in a Herdr tab.
- [GitHub CLI](https://cli.github.com/) (`gh`), for pull requests and the worktree sweep.
- The Paper MCP server, for front-end work. Without it, the design step is skipped.
- Optional: [Tailscale](https://tailscale.com), to use the dashboard from your other devices.
- Optional: an [Obsidian](https://obsidian.md) vault in `JIDOKA_VAULT`.

See the Anthropic documentation for [skills](https://code.claude.com/docs/en/skills) and [subagents](https://code.claude.com/docs/en/sub-agents).
