---
name: register-plan
description: Register the plan of a project in jidoka - a Linear project, a Shortcut epic, or a parent ticket - when the user already wrote that plan outside jidoka, often with another model. Writes goal.md and plan.md from the jidoka templates, the plan record (`kind: plan`) in the workflows folder, and one `ready` work order per ticket of the plan, so the scheduler runs the tickets by priority with no Planner. Registering is approving. Any model can follow this file, also one outside Claude Code that only reads it. Use when the user says "register this plan in jidoka", "add the project plan to jidoka", "update the registered plan", "close the plan of this project", "registra o plano no jidoka", "inclui o plano do projeto no jidoka", "atualiza o plano registrado", or "fecha o plano do projeto".
---

# Register a plan

A project is not a work order in jidoka. It is a plan record: one folder in
the workflows folder with `state.md` (`kind: plan`), `goal.md`, and
`plan.md`. Each ticket of the project is a normal work order with
`plan: <PLAN>`. The scheduler starts a Lead for it by priority, like every
other ticket, and the Lead's brief points to the plan record's `plan.md`.
No Planner runs for a ticket of a registered plan.

jidoka never plans a project. The user writes the plan outside jidoka and
registers it with this skill. Registering is approving: the tickets enter
the queue at the next pass of the scheduler.

## What this skill does not do

- It does not decide the content of the plan. The goal, the criteria, the
  split into tickets, and the technical plan come from the user or from
  material the user gave. When the material does not say something, write
  it as an assumption in `T6` and show it to the user before step 4.
- It does not start Leads, open tabs, or send messages to sessions. The
  scheduler does that from the state files.
- It does not change the status of a work order that is not in the plan's
  `B · Tickets` table.
- It does not write code, tests, or pull requests.

## Inputs

Get these from the user before you write a file:

1. The URL of the project, the epic, or the parent ticket.
2. The repository: the main checkout of the repository with most of the
   work, as a full path, or `none` when each ticket names its own.
3. The plan: a written `goal.md` and `plan.md`, or the user's material to
   turn into them (a document, a chat, a list of tickets).

Also read these values. When you cannot run commands, ask the user for
them:

- `JIDOKA_WORKFLOWS`: the workflows folder. Default `~/claude-workflows`.
- `JIDOKA_VAULT`: the root of an Obsidian vault, or unset.
- `JIDOKA_LANGUAGE`: `en` (default) or `pt-BR`.
- The jidoka checkout: the folder that holds this file. The templates are
  in `skills/orchestrated-development/templates/` of that checkout.

In this file, `<workflows>` is the workflows folder and `<PLAN>` is the
plan id of step 1. Take every time from `date +%FT%T%z` when you write it.
Never estimate a time.

## Steps

Steps 1 and 3 decide what you will write. Do them first, without writing a
file. Show the user the plan id, the folders, and the rows of
`B · Tickets`, and wait for the user's yes. Then write the files of steps 2,
4, and 5.

### 1. Work out the plan id

The plan id is the folder name and the `ticket:` of the plan record. The
dashboard and the scheduler find the plan of a ticket by this id, so use
exactly this rule:

- A Linear project: `P-` and the project name in uppercase, accents
  dropped, every run of other characters as one hyphen, no hyphen at the
  start or the end, at most 40 characters after `P-` (then no hyphen at the
  end). An empty result is `P-PROJECT`. For example, the project "Billing
  export: v2" is `P-BILLING-EXPORT-V2`.
- A Shortcut epic: `sc-epic-<epic id>`, for example `sc-epic-4120`.
- A parent ticket: the ticket id. Linear: `ACM-7200`. Shortcut story:
  `sc-<story id>`.

A ticket with a parent ticket and a project matches the parent ticket's
plan first, then the project's, then the epic's.

When `<workflows>/<PLAN>/state.md` already exists, read it first. With
`kind: plan`, this is an update: go to "Update a registered plan". With
`kind: work_order` or no `kind`, stop and tell the user: the folder holds a
work order, not a plan.

### 2. Write goal.md and plan.md

Copy `goal.<language>.md` and `plan.<language>.md` from the templates, with
the suffix of `JIDOKA_LANGUAGE`, and fill them from the user's plan. Keep
every heading and every ID (`RF`, `RNF`, `AC`, `T1` to `T8`): the Leads find
the sections by ID. "Where goal and plan live" in
`skills/orchestrated-development/SKILL.md` has the full rules. In short:

- With `JIDOKA_VAULT` set and the folder present: write the two files in
  `$JIDOKA_VAULT/<repo>/<folder>/`, and link each file into
  `<workflows>/<PLAN>/`:

  ```sh
  note="$JIDOKA_VAULT/<repo>/<folder>"
  mkdir -p "$note" "<workflows>/<PLAN>"
  ln -sf "$note/goal.md" "<workflows>/<PLAN>/goal.md"
  ln -sf "$note/plan.md" "<workflows>/<PLAN>/plan.md"
  ```

  `<repo>` is the repository name, lowercase, spaces as hyphens (with
  `repo: none`, the repository of most rows). `<folder>` is
  `Projects/<slug>` (`Projetos/<slug>` in `pt-BR`) for a project or an
  epic, and `Tickets/<TICKET>-<slug>` for a parent ticket. `<slug>` is the
  title, lowercase, without accents, spaces and slashes as hyphens. Link
  each file, never the folder.
- Else: write the two files as plain files in `<workflows>/<PLAN>/`.

In the frontmatter of both files: `kind` is `project`, `epic`, or
`parent-ticket`; `ticket: <PLAN>`; `url` is the URL of the input. In
`goal.md`, `source:` says where the goal comes from (for example "project
description and the user's plan document"), and `design:` is `none` unless
the user's plan has a design. The goal comes from the project's description
and the user's material, never from one of its tickets.

### 3. Fill B · Tickets

`B · Tickets` in `plan.md` has one row per ticket of the project:

| # | What | Repo | Closes | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [ACM-7201](https://linear.app/acme/issue/ACM-7201) | Export rows as CSV | `app-alfa` | [[goal#02 Acceptance criteria\|AC1, AC2]] | — | ready |
| [ACM-7202](https://linear.app/acme/issue/ACM-7202) | Send the export by email | `app-alfa` | [[goal#02 Acceptance criteria\|AC3]] | ACM-7201 | ready |

- `#`: the ticket id as a link to the ticket. A ticket that is not in the
  tracker yet gets `P1`, `P2`, … (see step 5).
- `Repo`: the repository of the ticket.
- `Closes`: the criteria of `goal.md` that the ticket proves.
- `Depends on`: the ticket ids that must be done first, or `—`.
- `Status`: `ready`, or `done` when the ticket is already done in the
  tracker.

Keep the column headings of the template that you copied: the example
above is the `en` template, and the `pt-BR` template has the same columns
with its own headings. The status words `ready` and `done` stay in English
in both languages. The template's own status "proposed" is only for a row
with a proposal id.

Every criterion of `goal.md` is closed by at least one row. Leave
`### Deviations` (`### Desvios` in `pt-BR`) with "Nothing" ("Nada"): the
Leads write there.

### 4. Write the plan record

Register only what the user gave or confirmed. Take the time with
`date +%FT%T%z` and write `<workflows>/<PLAN>/state.md` exactly in this
format:

```markdown
---
ticket: P-BILLING-EXPORT
title: "Billing export"
url: https://linear.app/acme/project/billing-export-0a1b2c3d
kind: plan
repo: /Users/dev/www/app-alfa
approved: 2026-12-18T11:00:00-0300
closed: none
updated: 2026-12-18T11:00:00-0300
---

## Log

- 2026-12-18T11:00:00-0300 registered: plan approved by the user (register-plan)
```

- `repo`: the main checkout as a full path, or `none`.
- `closed: none` while the project is open.
- The title is in double quotes.

Then, in the frontmatter of `goal.md` and `plan.md`, set `status: approved`
and add `approved:` with the same time.

### 5. Write the work orders of the tickets

For each row of `B · Tickets` whose ticket exists in the tracker, write
`<workflows>/<TICKET>/state.md`.

A row with a proposal id (`P1`, …) is a ticket that is not in the tracker
yet. Create it in the tracker only when the user asked for it: in the
project, the epic, or under the parent ticket, with its blocked-by
relations. Then put the ticket link in the row. Otherwise leave the row as
it is, and tell the user that it gets no work order until the ticket
exists.

When the file does not exist, write it exactly in this format:

```markdown
---
ticket: ACM-7202
title: "Send the export by email"
url: https://linear.app/acme/issue/ACM-7202
type: feature
kind: work_order
plan: P-BILLING-EXPORT
paused: none
depends_on: ACM-7201
score: none
repo: /Users/dev/www/app-alfa
worktree: none
planner: none
lead: none
client: claude-acme
auto: false
pr: none
status: ready
updated: 2026-12-18T11:00:00-0300
---

## Score

## Planned files

## Needs you

## Answered

## Decisions

## Files touched

## Log

- 2026-12-18T11:00:00-0300 ready: a ticket of the plan P-BILLING-EXPORT
```

- `type`: `bug` or `feature`, from the tracker.
- `depends_on`: the row's `Depends on` as ticket ids separated by spaces,
  or `none`.
- `repo`: the main checkout of the row's repository, as a full path.
- `client`: the Claude account that works on that repository: the name of
  its account folder without the dot (`~/.claude-acme` is `claude-acme`).
  Ask the user when you do not know it.
- `auto: false`.
- `status: ready`, or `done` when the ticket is already done in the tracker.
- `## Planned files`: the `T1` files of that row, one path per line, when
  `T1` marks them.
- Do not write `pause_sent`. The scheduler writes it.

When the file exists, keep its Log, its other sections, and its other
fields. Change only these:

- set `plan: <PLAN>` and `depends_on` from the row, and set `updated`;
- remove `shape` and `parent` when they are there;
- set `status: ready` only when the status is `ready`, empty, or a Todo word
  (`idle`, `queued`, `new`, `todo`). Keep any later status: the work already
  started;
- when the status is `planning`, `designing`, or `waiting_approval`, the
  ticket has a Planner of its own. Do not change the file. Tell the user,
  and change it only when the user confirms;
- keep `paused` as it is;
- append the Log line `- <time> plan: <PLAN> (register-plan)`.

Never change the work order of a ticket that is not in the table.

### 6. Verify

- Read back each file that you wrote. Check the frontmatter: the fields of
  the formats above, `ticket:` equal to the folder name, and the times
  from `date`.
- When `JIDOKA_VAULT` is set, check that `goal.md` and `plan.md` in
  `<workflows>/<PLAN>/` are links to the vault files.
- When you can run commands in the jidoka checkout, run
  `pnpm runner --once --dry-run` in `dashboard/`. It writes nothing. No
  ticket of the plan may wait with `project_without_plan`.
- Tell the user what you wrote: the plan folder, the vault folder, and one
  line per ticket with its status and `depends_on`. Tell the user that the
  tickets now enter the queue by priority, with the same limits as every
  other ticket.

## Update a registered plan

- Rewrite `plan.md` (and `goal.md` when the goal changes) in place. Keep
  `status: approved` and `approved:`: the update is approved too.
- Append one Log line to the plan record:
  `- <time> updated: <what changed> (register-plan)`, and set `updated`.
- A new row of `B · Tickets`: do step 5 for it.
- A row that you remove: do not change its work order. Tell the user, who
  can cancel or keep the ticket.
- A changed `Depends on`: set `depends_on` in that ticket's work order.

## Close and reopen a plan

- Close, when the project ends: set `closed: <time>` and `updated` in the
  plan record, and append `- <time> closed (register-plan)`. Do not delete
  the folder or its files: the work orders of its tickets link to them. A
  new ticket of that project then gets a Planner of its own, like a ticket
  with no project.
- Reopen: set `closed: none` and `updated`, and append
  `- <time> reopened (register-plan)`. A new plan for the same project uses
  the same plan id: reopen the record, then follow "Update a registered
  plan".

## Rules

- Registering is approving. Register only what the user gave or confirmed.
  Show the plan id, the folder, and the rows before you write the plan
  record.
- Write only in `<workflows>/<PLAN>/`, in `<workflows>/<TICKET>/` for the
  tickets of the table, and in the one vault folder of step 2. Never write
  in other vault folders or in `.obsidian/`.
- Never change a work order that is not in the table. Never delete a state
  file, a plan record, or a folder.
- Never write `paused` or `pause_sent`. The dashboard and the scheduler own
  them.
- The user's own vault and workflows folder hold real data: do not
  anonymize it. But never copy real data (company, client, people, ticket
  ids, URLs) into the jidoka repository. Its examples use only `acme`,
  `ACM-…`, `app-alfa`, `app-beta`, `Alex`, and `/Users/dev`.
