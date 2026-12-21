---
name: orchestrated-development
description: Orchestrate non-trivial repository development through parent-led investigation, a written finish line with obstacles, a Paper design for front-end work by the opus-medium-paper-designer subagent, planning, failing tests first by the opus-xhigh-tdd-expert subagent, implementation by the opus-xhigh-implementer subagent, parent review, runtime verification with screenshot evidence by the opus-xhigh-evidence-verifier subagent, parent acceptance, and pull-request publication by the sonnet-pr-writer subagent. The primary model acts as architect, reviewer and approver; five subagent workers do the design, test-first, implementation, verification and publication work. Use for features, substantial fixes, maintenance, refactors, and tests — trigger on "orchestrated development", "delega a implementação", "roda com os subagentes sonnet", "implementa com o workflow orquestrado". Do not use for read-only analysis, diagnosis without requested fixes, or tiny mechanical changes.
---

# Orchestrated Development

Run non-trivial development work with the primary agent as orchestrator,
architectural owner, reviewer, and final approver.

## Communication

Be concise without sacrificing technical accuracy.

- No greetings, filler, or conversational padding.
- Do not restate the user's request.
- Do not narrate routine tool calls.
- Do not explain obvious code changes.
- Prefer short paragraphs and bullets.
- Report only relevant findings, decisions, errors, and tradeoffs.
- Do not summarize work again after already describing it.
- Do not offer additional help unless useful.
- For errors and logs, quote only decisive lines.
- Keep code, commands, identifiers, and technical terminology exact.
- Link every identifier the user will read. In plans, gates, reports, and
  files for the user, a ticket, project, epic, pull request, or commit is
  a Markdown link with the id as its text: `[ACM-6543](<ticket URL>)`,
  `[PR #5363](<PR URL>)`, never a bare number. This includes other tickets
  and pull requests you mention. Find the URL in the tracker or with
  `gh pr view <n> --json url`.
- If a decision has meaningful tradeoffs, explain them normally.

## Roles

The primary agent (the session model — e.g. Fable/Opus) owns project-state
interpretation, ticket selection, investigation, architecture, implementation
planning, risk analysis, review of the actual diff, and final acceptance.

Custom agents are:

- `opus-medium-paper-designer` (latest Opus, effort medium; high in `new`
  mode): draws the screens of a front-end ticket in Paper before any code,
  on a new draft page. Never edits the repository or existing Paper pages.
- `opus-xhigh-tdd-expert` (latest Opus, effort medium; the name is historical): writes the unit tests
  before the implementation. It protects the existing code that the plan
  changes with tests that pass, and writes tests for the new behavior that
  fail until the implementer is done. Writes only test files, never source.
- `opus-xhigh-implementer` (latest Opus, effort medium; the name is historical): the only write-heavy
  implementation and fix worker.
- `opus-xhigh-evidence-verifier` (latest Opus, effort medium; the name is historical): the only agent that runs
  the application under test. Exercises the changed behavior and captures
  evidence. Writes only evidence files, never source.
- `sonnet-pr-writer` (Sonnet, effort medium): the final branch, commit, push,
  and pull-request worker.

Do not create an architectural reviewer subagent. Review of the diff and final
acceptance remain with the primary agent. The evidence verifier is not a
reviewer — it reports what the running application does, and the primary agent
decides what that means.

## Completion boundary

For substantial development requests, runtime verification with captured
evidence, branch creation, commit, push, and pull-request creation are part of
completion unless the user requests local-only work, says not to create a pull
request, repository instructions prohibit it, or authentication, permissions,
or external state block publication.

Never merge automatically.

For a very small or mechanical change, the primary agent may implement
directly when delegation would cost substantially more than the change. It
must still inspect the diff and run proportionate validation.

That allowance covers implementation only. If the change has a runnable
surface, runtime verification still goes to `opus-xhigh-evidence-verifier` — a
change small enough to write directly is not thereby small enough to verify
directly.

## Workflow

### 1. Establish the baseline

Before changing anything:

- Read every applicable `CLAUDE.md` (root and app-specific).
- Inspect the current branch, Git status, existing diff, recent commits,
  remotes, and relevant open pull requests when available.
- Record pre-existing or unrelated changes so they are not confused with
  worker output.
- Use the repository's existing ticket, roadmap, planning, or project-state
  mechanism (tracker tickets, a project index file when one exists).
- Resume existing in-progress work before selecting later work.
- Use a user-supplied ticket or task directly.
- When no task was supplied, select work only from clear repository evidence.
  Ask the user when the choice would materially change scope.

### 2. Understand (no code)

Find out what the work asks before you read any code. Read the ticket, its
comments, and its project's plan when it has one (see "Tickets with a
project plan"), the docs, logs, data, and the current screens. Do not read source code in this
step: the goal says what and how it is proven, never how it is built. The
code belongs to step 3.

Gather the context yourself. Do not ask the user for context, and do not open a
loop of questions. When something is unclear, choose the most likely answer,
write it as an assumption, and go on. The most likely answer is the one
closest to what the ticket and its project's plan already say ("Before you
ask").
The user corrects assumptions at the gate. Only two kinds of question go to the user, and only at a gate, in
`5. Decisions for you`: a product decision (UX, copy, policy, who may do
what, cost) and an action that is hard to undo (a migration of existing
rows, billing, auth of existing users, real emails, production config).

For a bug with a runnable surface, spawn `opus-xhigh-evidence-verifier` in
`reproduce` mode before you write the plan. Give it the expected result, what
happens instead, the trigger, the environment (staging or localhost), and how
to reach it. It tries twice, with the state reset between the tries, through
the path a user takes, and never forces the symptom. Put its verdict and
evidence path in the plan. When it says anything other than Reproduced, say so
in `1. The problem`.

### 2a. Define the finish line

Before any design or plan, write `goal.md` from the template
`templates/goal.<language>.md` in this skill's base directory (see "Where
goal and plan live" for the path and the language). It has three parts:

- `01 Requirements`: what the work asks. Functional (`RF1`, `RF2`, …) and
  non-functional (`RNF1`, …: performance, security, accessibility,
  compatibility). Each one ends with a block id (`^rf1`) so other notes link
  to it. No proof here.
- `02 Acceptance criteria`: a table. Each criterion (`AC1`, …) links the
  requirement it proves, says given / when / then, and has a **finish line**:
  what is measured, the value that passes, and who proves it (TDD, Verifier,
  or Review). A criterion without a value or an owner is not finished: give
  it one, or put the missing value in `5. Decisions for you` when only the
  user can give it. Every requirement has at least one criterion.
- `03 Obstacles`: three callouts. **Out of scope**: valid requests that are
  not this work. **Forbidden approach**: how not to solve it, and why.
  **Forbidden area**: paths or modules the diff must not touch.

Fill the frontmatter: `url` is the ticket, project, or epic URL, and the
title links to it. `design:` is `none` when the work changes no screen (back
end, scripts, configuration), `adjust` when it changes a screen that exists,
and `new` when the screen does not exist and the Paper file has nothing like
it, or the ticket asks for exploration. When in doubt, choose `adjust`.

The finish line is the stop condition for every loop below: the work is done
when every criterion has its proof at the passing value and no obstacle is
crossed. The user approves `goal.md` at the first gate: the design gate when
`design` is not `none`, otherwise the plan gate.

#### Refine stays in the plan, change goes back to the goal

The code read in step 3 can only refine the goal, never change it quietly.

- Refine: detail what the goal already says (the list behind "every email
  type", the files behind "no SendHub code"). It goes in the plan.
- Change: something the description did not foresee (a new requirement, a
  new obstacle, a criterion that cannot hold). Add it to `goal.md` marked
  🆕, list it under `Goal changes` in the plan, and the user approves it at
  the plan gate.

### Where goal and plan live

Two environment variables decide this:

- `JIDOKA_LANGUAGE`: the language of the headings and fixed text of
  `goal.md` and `plan.md`. `en` (default) or `pt-BR`. Pick the template with
  the same suffix. IDs (`RF`, `RNF`, `AC`, `T1`) never change, so agents find
  sections by ID in either language.
- `JIDOKA_VAULT`: the root of an Obsidian vault. When it is unset, or the
  folder does not exist on this machine, write both files in
  `~/claude-workflows/<ticket-id-or-slug>/`, as plain files.

When the vault exists, write the real files in the vault and link them from
the workflow folder, so every agent keeps reading the same path:

```sh
note="$JIDOKA_VAULT/<repo>/<folder>"   # see below
mkdir -p "$note" ~/claude-workflows/<TICKET>
ln -sf "$note/goal.md" ~/claude-workflows/<TICKET>/goal.md
ln -sf "$note/plan.md" ~/claude-workflows/<TICKET>/plan.md
```

- `<repo>`: the repository name, lowercase, spaces as hyphens (the same rule
  as the Paper file). For work across repositories, the one with most of the
  work.
- `<folder>`: `Tickets/<TICKET>-<slug>` for a single ticket or a parent
  ticket; `Projects/<slug>` (`Projetos/<slug>` in `pt-BR`) for a project or
  an epic. `<slug>`: the title, lowercase, without accents, spaces and
  slashes as hyphens.
- Link each file, never the folder: Obsidian and its git sync handle a
  linked folder badly.
- Only `goal.md` and `plan.md` go to the vault. `state.md`, `tdd.md`,
  evidence, and design exports stay in `~/claude-workflows`.
- Write only in that folder. Never touch other folders of the vault or its
  `.obsidian/`.

Write for Obsidian: frontmatter properties, tables, callouts, and links
(`[[goal#^rf1|RF1]]`, `[[goal#02 Acceptance criteria|AC1]]`). In a table,
escape the pipe of a link as `\|`.

### Tickets with a project plan

A project is a Linear project, a Shortcut epic, or a parent ticket with
child tickets. A project is not a work order. It is a plan record:
`~/claude-workflows/<PLAN>/state.md` with `kind: plan`, and `goal.md` and
`plan.md` in the same folder. The user writes the project's plan outside
jidoka and registers it with the `register-plan` skill. Registering is
approving.

- Every ticket is one kind of work order. A ticket of a project has
  `plan: <PLAN>` in its state file; any other ticket has `plan: none`. The
  queue rules (priority, `depends_on`, the board's places, the account's
  limit) are the same for all tickets.
- The only difference: the plan already exists. No Planner runs for the
  ticket, and the `Plan:` line of the Lead's brief points to the plan
  record's `plan.md`.
- Detect it in step 2: the ticket's parent ticket, `project` (Linear), or
  `epic` (Shortcut), in this order. The plan id is the parent ticket's id,
  `P-<PROJECT NAME>`, or `sc-epic-<id>` (the exact rule is in
  `register-plan`). A ticket with none of them owns its goal and plan.
- The project's goal comes from the project's description (project
  overview, epic description, parent ticket). Never from one of its
  tickets.
- The project's plan has `B · Tickets`: one row per ticket, with the
  criteria it closes, its repository, what it depends on, and its status.
- A ticket of a registered plan returns to the user only on a deviation: a
  new criterion, an obstacle it must cross, a product decision, or a change
  in a contract between two tickets of the plan. The deviation goes under
  `Deviations` in the project's plan.
- A ticket whose project has no plan record waits with the reason
  `project_without_plan`. The user registers the plan, or chooses "plan
  only this ticket": the ticket then gets `plan: none` and a Planner of its
  own.
- A plan record with a time in `closed:` is closed. A new ticket of that
  project gets a Planner of its own, as a ticket with no project.
- The Planner never plans a project, an epic, or a parent ticket on its own
  initiative. The one exception is in `opus-high-planner`: the plan of one
  ticket splits it into several tickets, and that ticket becomes a plan
  record.

### 2b. Design in Paper (front-end only)

Skip this step when `goal.md` says `design: none`. Skip it also when this
session has no Paper MCP tools (`mcp__paper__*` or `mcp__Paper__*`, deferred
or loaded), and say so at the plan gate.

Spawn the custom agent named exactly `opus-medium-paper-designer` via the
Agent tool (`subagent_type: "opus-medium-paper-designer"`, no model
override). In `new` mode, pass `effort: "high"` on the Agent call; in
`adjust` mode, pass no effort. Provide the ticket identifier and title, the
mode, the `goal.md` path, the repository name (the name of the repository,
not of the worktree folder), and the screens in scope with where they live
in the code.

The designer works in the Paper file named like the repository (lowercase,
spaces as hyphens), on a new page `Rascunho · <TICKET> · <title>`. It never
changes existing pages. It writes `design.md` and exports the artboards to
`~/claude-workflows/<ticket-id-or-slug>/design/`.

Design gate. Show the user `goal.md` and the design: the Paper page URL from
`design.md`, the mode, and the design decisions it lists. Wait for an
answer. Do not write the plan before the user approves the design.

- Approved: go to step 3. The approved `Depois` is part of the contract.
- Changes: send the user's words to the same designer via SendMessage. It
  iterates in Paper, never in code.
- In `adjust` mode the user may ask for options: send that request to the
  designer, which then draws them as in `new` mode.
- In `new` mode the user picks an option, and the designer draws that one at
  high fidelity. Show the result at the gate again.

### 3. Architect and approve a plan

Now read the code. Perform proportionate investigation of the affected
architecture, ownership, existing patterns, reusable code, callers,
dependencies, data flow, tests, integration boundaries, failure modes, and
edge cases. Consider security, authorization, data integrity, compatibility,
concurrency, and performance when relevant. Keep it focused, and reuse
context already established in the task. Record what you find as before ×
after. When the code changes the goal, follow "Refine stays in the plan,
change goes back to the goal".

Write `plan.md` from `templates/plan.<language>.md`, next to `goal.md`.
Every section is present, in this order; an empty one says "Nothing".

**A · Summary for you**, at most 25 lines before the tables, in product
words. The user must see the problem and the request before any code detail.

1. The problem: two to four sentences. What is wrong or missing today, for
   whom, and the effect.
2. What the ticket asks: who wrote it, and what that person asks for or
   proposes, close to their words, as bullets. When it proposes no solution,
   say so.
3. What we will do: two to five bullets, then one line: "Same as the
   ticket", or each difference and why.
4. Before and after: a table of screens, files, or behaviors, today and
   after.
5. Decisions for you: only product decisions and actions that are hard to
   undo (step 2), one callout each, with your recommendation. "None" when
   there are none. Choices you make alone go in `T6`. A decision that the
   ticket, its comments, its project's plan or a standing answer settles
   is not a decision for the user ("Before you ask"): it goes in `T6`.
6. Finish line: a short table of the criteria that matter most, each linked
   to its AC and requirement in `goal.md`, then one callout with the
   obstacles. When the user already approved `goal.md` at the design gate,
   write "goal.md, approved at the design gate" and the changes since then.

Add `Goal changes` after item 6 only when the code changed the goal.

**B · Tickets**: only for a project's plan (see "Tickets with a project
plan").

**C · Technical plan**, always these eight sections:

- `T1` Files before × after: a file tree.
- `T2` Modules: the API module (the public contract other code calls) and
  the implementation module behind it, and what each one owns.
- `T3` Contracts: API, state, data, protocol, or interface changes.
- `T4` Tests, per criterion: the existing code that needs a safety net, and
  the new tests (step 4), each naming the AC it proves.
- `T5` Edges and failures.
- `T6` Assumptions: what you chose instead of asking (step 2).
- `T7` Validation: the commands.
- `T8` Risks and worktree: known pre-existing changes, what can break.

A list the goal points to (an inventory behind "every email type") goes in
the section it belongs to, or under its own heading after `T6`.

The primary agent owns all architectural decisions. Give the worker enough
context to implement without repeating broad investigation.

### 4. Write the tests first

Before any production code changes, spawn the custom agent named exactly
`opus-xhigh-tdd-expert` via the Agent tool
(`subagent_type: "opus-xhigh-tdd-expert"`, no model override). Provide the
task or ticket identifier, the approved plan, the `goal.md` path, the module
boundaries from the plan, the existing code the plan changes, the new or changed behavior, the current
behavior the plan changes on purpose, and the baseline worktree state.

The worker writes only tests, in two phases:

1. Safety net: unit tests for the current behavior of the existing code that
   the plan changes and keeps. They must pass against the current code.
2. New behavior: unit tests for each acceptance criterion that `goal.md`
   gives to TDD, named with its ID (`AC3: …`), and each new or changed
   behavior. Test through the API module (its public contract), not
   through the implementation module. They must fail now, because the
   behavior does not exist yet.

It writes the commands and both test lists to
`~/claude-workflows/<ticket-id-or-slug>/tdd.md`.

Review the tests as the contract for the implementation. Check that they
cover the plan and its edge cases, test behavior and not internals, and fail
for the right reason. Send corrections to the same agent via SendMessage. If
a safety-net test finds a bug in the current code, decide whether the plan
changes; ask the user when the scope changes.

When you accept the tests, record their fingerprint from the `## Test files`
list in `tdd.md`:

```sh
shasum -a 256 <test files> > ~/claude-workflows/<ticket-id-or-slug>/tdd.sha256
```

Record it again after every correction you approve later.

Skip this step only when the change has no unit-testable code (documentation,
configuration, pure styling) or the affected code has no unit test runner.
Say so explicitly, with the reason.

### 5. Delegate implementation

Spawn the custom agent named exactly `opus-xhigh-implementer` via the Agent
tool (`subagent_type: "opus-xhigh-implementer"`). Provide the task or ticket
identifier, approved plan, the `goal.md` path, the `design.md` path when step
2b ran, relevant architectural context, baseline worktree state, excluded
scope, validation expectations, and the `tdd.md` path from step 4.

The implementer makes the new tests pass and keeps the safety net passing. It
never edits, skips, or deletes those tests. If a test looks wrong, it stops
and escalates; you decide, and a test correction goes to the TDD expert.

Do NOT pass a `model` override on the Agent call — the agent definition owns
its model and reasoning effort. Only one write-heavy agent may work on the
task at a time: the TDD expert finishes before the implementer starts. Do not
spawn competing implementers or parallel writers.

Note the returned agent id: corrections go back to the SAME agent via
SendMessage, which preserves its context. Wait for implementation and
validation to finish before reviewing.

### 6. Review the actual diff

The primary agent must inspect Git status and the complete resulting diff
against the recorded baseline (`git diff`, `git status`). Never accept
implementation solely from the worker summary or because tests pass.

When step 4 ran, check that the TDD tests did not change:

```sh
shasum -a 256 -c ~/claude-workflows/<ticket-id-or-slug>/tdd.sha256
```

A changed test file is a finding, unless you approved the change.

Review correctness, requirements coverage, architecture, ownership,
unnecessary complexity, regressions, assumptions, edge cases, failure
handling, compatibility, test quality, maintainability, security,
authorization, concurrency, migrations, destructive behavior, performance,
and unrelated changes when relevant.

Look for code that can be deleted, reused, or replaced by existing or native
functionality.

Check the diff against `goal.md`: no obstacle crossed, and the module
boundaries of the plan kept (callers use the API module, never the
implementation module behind it). A crossed obstacle is a finding.

### 7. Correct substantive findings

Send precise corrective instructions to the same `opus-xhigh-implementer`
agent via SendMessage (using the agent id from step 5). Include the affected
behavior or location, why it is incorrect, the expected correction, and
validation that must be rerun.

Do not spawn a replacement implementer. Avoid correction loops for cosmetic
preferences handled by formatters or linters.

The primary agent may directly fix a tiny mechanical issue when clearly more
efficient. Architecture-sensitive corrections return to the implementer.

### 8. Verify the tests and the running application

Once the diff is correct, spawn the custom agent named exactly
`opus-xhigh-evidence-verifier` via the Agent tool
(`subagent_type: "opus-xhigh-evidence-verifier"`, no model override). Ensure the
implementer has finished first — the two must never run at the same time.

Provide the ticket identifier or task slug, the change summary and changed
files, the `goal.md` path (the criteria it proves, by ID, and the obstacles
to check), the `design/depois.png` path when step 2b ran, how to reach the affected behavior
(route, screen, command, endpoint), and any flags, credentials, personas, or
seed data the scenario needs. Reaching the changed behavior is the point;
without a concrete entry point the worker verifies nothing.

When step 4 ran, also give the `tdd.md` path. The verifier first runs both
test groups and saves their output as evidence. Every safety-net test and
every new test must pass, and the test files must match `tdd.sha256`. Then it
exercises the running application.

For a bug, also give the scenario from the step 2 reproduction. The verifier
runs it twice on the fixed code, and the bug must show in neither try.

Evidence is written to `~/claude-workflows/<ticket-id-or-slug>/evidences`,
outside every repository so it can never be swept into the pull request.

Skip this step only when the change has no runnable surface at all — pure
documentation, comments, or configuration that nothing executes — and step 4
wrote no tests. Say so explicitly; never skip it silently to save time.

A verdict other than Verified returns to step 7: send the evidence and the
precise failure to the same `opus-xhigh-implementer` agent. After the fix,
re-verify by spawning `opus-xhigh-evidence-verifier` again — never by checking it
yourself because the remaining doubt is small.

A re-verify runs only what the fix can change: the scenarios that failed, the
scenarios whose code the fix changed, and one adjacent case. This applies to
every later round, also to fixes for review comments and failed checks on the
pull request. Give the verifier that list and the diff of the fix. The
verifier wrote `evidences/RUNBOOK.md` in its first run (how to start the
application, log in, and run each script): name that file in the brief, and
do not repeat what it says. The full
scenario set of the brief (every persona, flag, and screen) runs once, in the
first verify. Run it again only when the fix changes code that the whole set
uses, and say why in the brief.

Do not proceed to acceptance on a Partially verified, Not verified, or Blocked
result.

Inspect the evidence yourself. A worker's claim that a screenshot shows the
expected state is not the same as the screenshot showing it. Read the
verifier's text report first, then open only the images that decide a
criterion. Each image you open stays in your context for the rest of the
ticket.

#### The primary agent never captures evidence itself

Verification runs in the worker, always. The primary agent must not, at any
point in this workflow:

- start, serve, or free ports for the application under test;
- drive a browser, simulator, or UI against it;
- take a screenshot or write anything into the evidence directory;
- run an end-to-end or manual scenario to satisfy itself the change works.

This holds regardless of how small the change looks, how confident the diff
review left you, how much faster doing it yourself would be, whether the
application is already running, whether the check is "just one page", or
whether a prior verification already passed and only a small delta remains.
Cost and convenience are never a reason to absorb this step.

Reading the returned evidence, judging whether it proves the criteria, and
rejecting insufficient evidence are the primary agent's job. Producing it is
not. If the evidence is inadequate, send the worker back with a more precise
scenario instead of capturing the missing shot yourself.

The only permitted exception is an explicit user instruction to skip
delegation. Announce it when it happens.

#### Post the proof on the ticket

This is a rule for every board, not a setting. On a Verified verdict, the
verifier writes `evidences/ticket-proof.md`: how the change was tested, the
steps a person can repeat, the result per acceptance criterion, and the
images to attach. After you inspect the evidence, post that file as one
comment on the tracker ticket and attach the images it lists. Before you
post, check that no listed image shows real personal or customer data.

- One comment per ticket. On a later verification round, update that comment
  instead of adding a new one.
- Write the comment URL in the state file Log and give it to the PR worker:
  the pull request links to the comment. Do not upload the images to GitHub.
- Skip it when the work has no tracker ticket or no runnable surface, and say
  so in the Log.
- If the tracker refuses the comment or an upload, do not stop the ticket:
  write the reason in the Log and give the PR worker the local evidence path.

### 9. Perform final acceptance

Confirm every acceptance criterion in `goal.md` has its proof at the passing
value, then confirm architectural consistency,
scope, tests, highest-signal checks, and error handling. Confirm applicable
security, authorization, integrity, compatibility, concurrency, migration,
and performance concerns are resolved.

Run lint, type checks, builds, schema validation, and the test suite when
relevant — these are static or headless checks the primary agent owns. Any
check that requires the application to be running belongs to step 8 and its
worker, never to the parent.

Update repository planning state and acceptance evidence only when the task is
genuinely complete.

### 10. Publish the pull request

After final acceptance, spawn the custom agent named exactly
`sonnet-pr-writer` via the Agent tool (`subagent_type: "sonnet-pr-writer"`,
no model override). Provide the approved file scope, ticket or task
identifier, implementation summary, a before × after of the change (screens
or behavior, and the Paper draft page URL when step 2b ran), validation
results, the verification verdict and evidence directory, the URL of the proof comment on the ticket (step 8), architectural decisions worth recording,
the `decided:` and `finding:` lines of `## Decisions` (for a section
"Decisions taken without asking" in the description), intended base branch, and known limitations or follow-ups.

Do not reach this step without either a Verified verdict from
`opus-xhigh-evidence-verifier` or an explicitly stated reason the change has no
runnable surface. A pull request opened on self-assurance instead of captured
evidence is the failure this workflow exists to prevent.

Ensure no other write-heavy agent is active. The PR worker may create the
branch, commit, push, and open the pull request using repository conventions
and `gh` when available.

If the PR worker finds a substantive problem, return control to the primary
agent. The PR worker must not redesign or hide failing validation.

Never merge, force-push, rewrite unrelated history, discard unrelated changes,
or use destructive Git operations.

## Running as a Lead

This section applies only when the first message says this session is a Lead
and gives the state file. Otherwise, ignore it.

The Lead reports only through its state file: the status and the Log. It
sends no message to another session. At start, read the state file before
anything else: the jidoka scheduler may restart a work order whose session
died, and the file says where the work stands.

Workflow files live in `$JIDOKA_WORKFLOWS` (default `~/claude-workflows`).
For a Lead, every `~/claude-workflows` path in this skill means that
folder.

The Lead is the technical owner of its work order. The Planner already ran
steps 1–3, or the user registered the project's plan, and the plan is
approved. Rules:

1. The session starts in the worktree named in the brief. Work only there,
   and never in the main checkout. If the cwd is not that worktree, ask
   (rule 4).
2. Start. Read the repository's `CLAUDE.md` files and record the baseline
   (step 1). Read `goal.md`, the plan named in the brief (`Plan:`), and
   `design.md` when it exists. Then go to step 4. Do not run steps 2–3,
   write no goal or plan of your own, and pass no design or plan gate.
   - A ticket whose brief `Plan:` points to a plan record (`plan: <PLAN>`
     in the state file): the plan is the project's. Link the record's
     `goal.md` and `plan.md` into `~/claude-workflows/<TICKET>/`. Your row
     in `B · Tickets` says which criteria you close. Set your row's status
     as you go.
3. Own the state file, and keep `title`, `url`, `kind`, `plan`, `paused`,
   `pause_sent`, `depends_on`, `score`, `## Score`, and `## Planned files`.
   Never write `paused` or `pause_sent`: the dashboard and the scheduler
   own them. Update
   `status` and `updated` at every phase change: `testing` (step 4),
   `implementing` (steps 5–7), `verifying` (steps 8–9), `publishing`
   (step 10), `pr_open`, `merging` (optional, rule 7), `promoting`, `done`,
   and `blocked` or `failed`.

   The board. The ticket's column on its tracker board is not yours to
   move: the jidoka scheduler moves it from your `status`. The board always
   wins: when the scheduler sets your `status` to `done` or `cancelled`, or
   sets `paused:`, the board decided it. For `paused:`, do rule 12 when
   `PAUSE` comes. For `done` or `cancelled`, start nothing new, stop every
   process that you started, and stop. Never set the status back.
   Record decisions in `## Decisions`, and every file you change in
   `## Files touched` as soon as it changes. At every status change, ask, and
   report, append one line to `## Log`:
   `- <ISO 8601 time with offset> <what happened>`, for example
   `- 2026-11-10T14:05:00-03:00 pr_open: <url>`. Take the time for this line
   and for `updated` from `date +%FT%T%z` when you write them; never
   estimate it.

   Audit lines. Some events also get one Log line in a fixed format, so that
   a later audit can count them without reading free text. Write the line
   exactly like this, with ` | ` between the fields, and nothing after the
   last field. Put the details in a second, free line when you need one.

   - After each run of the evidence verifier:
     `verify: <verdict> | round <N> | <reproduce or verify> | effort <level>`.
     `<verdict>` is the verifier's word: `Verified`, `Partially verified`,
     `Not verified`, or `Blocked`. `<N>` starts at 1 and counts the
     verifier runs of this ticket. `<level>` is the effort you passed on
     the Agent call, or `default` when you passed none.
   - After each review of the diff (step 6):
     `diff: <N> findings | round <N>`. Count only the findings that you
     sent back to the implementer. `0 findings` when you sent none.
   - When a check of the pull request fails:
     `ci: failed | <own or other> | <check name>`. `own`: this ticket's
     change caused the failure. `other`: it fails without this change too.
   - When a review asks for changes:
     `review: changes | <N> threads | <bot or human>`.

   For example:
   `- 2026-11-10T15:20:00-03:00 verify: Not verified | round 1 | verify | effort default`.
4. Ask the user only on a hard block, and only when "Before you ask" leaves
   the question open. Write the ask in `## Needs you` of your own state file
   (see "Asks"). Set `blocked`, and wait. A hard block is:
   - a deviation from the plan or the finish line that the plan, the goal
     and the ticket do not settle: a new criterion, an obstacle to cross, a
     product decision, or a contract change with another ticket of the
     plan. Also write it as a callout under `Deviations` in the plan (the
     project's plan for a ticket with `plan:`), and mark the change 🆕 in
     `goal.md` when it changes the goal;
   - the work does not fit one pull request (see "One ticket, one pull
     request" below);
   - a CI or review failure that you cannot fix. When the failure is outside
     your change and can clear alone (CI starts no job, a provider is down),
     wait 30 minutes and retry once before you ask;
   - a regression difference on a yellow change (rule 10);
   - a pull request closed without a merge;
   - the Paper pages to promote the draft to, after the merge (rule 7).

   Settle everything else yourself. The answer arrives in this tab, from the
   dashboard or from the user, as `Re: a<N> · <type> · <ask>: <text>`. Move
   the item to `## Answered`, set the status back, and go on. Never ask only
   in this tab.
5. Call workers only through the Agent tool. Never start agents with
   `hc run`, never open tabs, and never start other Leads.
6. Other Leads can run apps at the same time. Give the evidence verifier a
   port that no other live process uses. Never stop a process that this Lead
   did not start.
7. Report only through the state file: the status and the Log line. Set
   `failed`, with the reason in the Log, only when the work cannot go on and
   no answer of the user can change that.

   After the pull request opens, set `pr_open`, write its URL to `pr:`, and
   add the Log line `pr_open: <url>`. Stay open until the pull request is
   merged.

   One ticket, one pull request. A work order opens one pull request, and
   the ticket ends when that pull request merges: the board and the
   scheduler follow one pull request per ticket. Never decide alone to
   deliver a ticket in phases or in several pull requests. When the work
   does not fit one pull request that a person can review:
   - stop before you open a second pull request, and before you start work
     that the first pull request does not hold;
   - ask the user (rule 4): propose the split as a list of new tickets, each
     with its scope, its "done when" and the ticket it waits for, and say
     what this ticket keeps;
   - after the user agrees, the new tickets are created in the tracker, in
     the same project, and each one gets its own work order with
     `depends_on`. This ticket keeps only what its one pull request holds.
   A pull request that an earlier round of this ticket merged is history:
   it stays in the Log, and `pr:` holds only the pull request of this
   round.

   Wait with `pr-watch.sh`, in this skill's base directory. Never arm a
   scheduler job (`CronCreate`, `/loop`, `ScheduleWakeup`) to poll the pull
   request: each wake re-reads your whole context. Check the pull request
   once, act on what needs action, then start the watcher in the background
   (Bash with `run_in_background`):

   ```sh
   <this skill's base directory>/pr-watch.sh <url>
   ```

   The watcher only reads the pull request with `gh`. It changes nothing and
   uses no tokens while it waits. When the pull request changes, it prints
   one line and exits, and you wake up. Act on the line, then start the
   watcher again.

   - `MERGED`: do the repository's post-merge steps. Do not move the
     ticket's column for the merge: the scheduler moves it. A post-PR skill
     that moves the ticket further (for example after a deploy) may still do
     so: jidoka moves a ticket forward only. Stop every process that you
     started, so that the jidoka
     scheduler can remove the worktree. When a Paper draft exists
     (`design.md`), ask which official pages get it, or whether to keep it
     as the record; set `promoting` while you wait. On pages, spawn the
     designer in `promote` mode with those pages. On keep, leave the draft.
     Never promote before the merge, and never without the user's answer.
     Then set `done` and append the Log line. This end is mandatory.
   - `CLOSED` without a merge: ask the user.
   - `CI_FAILED <checks>`, or `REVIEW` with requested changes or comments:
     fix the cause through the workers when it is clear (the implementer for
     code, a re-verify of only the affected scenarios as in step 8, the PR
     writer to push). A fix skill such as `/address-comments` runs in a
     subagent, not in this session. Otherwise ask the user.
   - `CI_GREEN`, an approval, or `TIMEOUT`: start the watcher again.
   - Optional: when the pull request is approved and its merge starts (a
     merge queue, auto-merge, or the merge itself), set `merging` and add
     the Log line `merging: <url>`. Set `done` only when the pull request is
     merged. A Lead that never sets `merging` is still correct.

   Post-PR skill. The brief's `Post-PR skill: /<skill>` line, or a later
   message `Post-PR skill changed: /<skill>` (or `default`), is the user's
   setting for this repository. With a skill: after `pr_open`, invoke it with
   the Skill tool and the pull request URL, and follow it instead of the
   watcher loop above, until the pull request is merged or closed. Then do
   the `MERGED` or `CLOSED` steps above. With `default` or no line: use the
   watcher loop. When the setting changes while you wait, switch at once.
   Other post-PR policies of the repository (its `CLAUDE.md`) still apply.
   Wait between steps with `pr-watch.sh` or the skill's own watcher, never
   with a scheduler job.

   Never set `done` while the pull request is open, even when the checks
   pass and only a human review remains. Never merge it yourself, unless the
   repository's post-PR policy does the merge (for example a babysit skill
   that merges after the required approvals). Never close your own tab: the
   jidoka scheduler closes it after `done`.
8. Messages in this tab come from the dashboard or from the user; treat both
   the same. Only `PAUSE` comes from the scheduler (rule 12).
9. If the state file already has `status: pr_open`, or a `pr:` URL that is
   still open, or the brief says `Resume: watch <url>`, the work is already
   done and only the pull request remains. Set `pr_open`, skip steps 1–10,
   and go to rule 7 with that pull request.
10. Yellow change: when the state file's `## Score` says
    `blast-radius 1: yellow`, the evidence verifier also compares main and
    the branch for each existing persona on the regression set of the plan
    (`T8`). A difference that the plan does not ask for: do not open the
    pull request. Ask the user, with the difference.
11. If the state file's `## Decisions` has `fix exists: <url>`, or the brief
    says `Auto-intake: verify <url>`, a fix already exists. Do not change
    code. Spawn the evidence verifier in `reproduce` mode on the
    code without the fix, then in `verify` mode on the code with it. Write
    the result (confirmed, insufficient, or inconclusive) to
    `~/claude-workflows/<TICKET>/verify.md`. Never open a pull request. Set
    `done`, with the `verify.md` path in the Log line.
12. Pause. A message with exactly the text `PAUSE` comes from the jidoka
    scheduler: the user paused this ticket. Then:
    - let the command in progress finish, and start nothing new: no step,
      no worker, no pull request;
    - stop every process that you started;
    - append the Log line `paused: <where you stopped and the next step>`;
    - set `status: ready` and `updated`;
    - stop, and wait.

    The scheduler then closes this tab. It closes the tab also when no
    `paused:` line comes 5 minutes after `PAUSE`, so write the line before
    you wait for a long worker. Keep `pr:`, and never close the pull
    request.
13. Resume. A brief with `Resume: paused at <time>` means that a Lead
    stopped this ticket before. Read the Log from the last `paused:` line,
    the worktree's `git status` and `git log`, and `pr:`. Go on from the
    next step that the line names. Do not redo the commits that the
    worktree has. If `pr:` is an open pull request, go to rule 9.

### Before you ask

The user answers most asks with the option that is closest to the approved
plan. Decide those yourself. Before every ask, the Planner and the Lead go
down this list and stop at the first step that settles the question:

1. Already answered. The plan (the project's plan for a ticket with
   `plan:`), `goal.md`, the ticket and its comments, or an item in
   `## Answered` gives the answer: follow it.
2. Standing answer. `~/claude-workflows/standing-answers.md`, when it
   exists, has one line for each kind of ask that the user already settled
   for later tickets: `- <GitHub org, or all> · <kind of ask> · <what to
   do>`. A line for your org or for `all` covers this ask: apply it. When
   an answer of the user says that it also holds for later tickets, add
   its line to this file.
3. You can do it. The ask is an action, and a tool, a skill or a connector
   of this session does it inside the plan: do it. Never ask the user to
   run a command, click a button, or check something that you can do
   yourself.
4. Closest to the plan. There are two or more options: take the one that is
   closest to the approved plan. In this order: what the ticket says; what
   the current code, or the code that the change replaces, does today; the
   pattern that the repository already uses; the smaller scope. When one
   commit in this pull request can undo the choice, take it and go on.
   Write `- decided: <question> → <choice> | <the plan or ticket line it
   follows>` in `## Decisions`.
5. Out of scope. A finding outside the plan (a bug in other code, a
   follow-up, a cleanup): write `- finding: <what and where>` in
   `## Decisions`. Do not ask whether to open a ticket, and do not open
   one.

Give every `decided:` and `finding:` line to the PR writer (step 10), so
that the user reads them in the pull request.

After step 5, ask only when one of these is true:

- the choice changes a criterion of `goal.md` or what the user of the
  product sees, and no option is closer to the plan than the others;
- the action is hard to undo outside the pull request (step 2: a migration
  of existing rows, billing, auth of existing users, real emails,
  production config, a third-party account);
- you need access that this session does not have (a login, a credential,
  a permission), and step 3 found no other way;
- it is one of the other hard blocks of rule 4.

A recommendation that is the closest option to the plan, and that a commit
can undo, is step 4. It is not an ask.

### Asks

The Planner and the Lead ask the user in their own state file, in this
format. The dashboard parses it and sends the answers.

```markdown
## Needs you

- 2026-12-02T10:23:00-03:00 · a2 · decision · ACM-7120: export the contract PDF in A4 or in Letter? · https://linear.app/acme/issue/ACM-7120
  - Why: the ticket does not say, and the two formats change the layout of every page.
  - Recommendation: A4; all acme customers are in Europe.
  - After your answer: I draw the chosen format and finish the plan.

## Answered

- 2026-12-01T16:02:00-03:00 · a1 · question · ACM-7120: may the PDF show the customer's tax id? · none
  - Why: the contract screen hides it today.
  - Recommendation: show it; the printed contract needs it.
  - After your answer: I add it to the PDF template.
  - Answer: 2026-12-01T16:20:00-03:00 · yes, show it
```

- The section titles follow `JIDOKA_LANGUAGE`: `## Needs you` and
  `## Answered` in `en`, `## Precisa de você` and `## Respondidos` in
  `pt-BR`. In a work order's state file they go after `## Planned files`
  and before `## Decisions`.
- One bullet per open item: `<time> · <id> · <type> · <the ask> · <where>`.
  `<id>` is `a<N>`: the highest number already used in this file (items and
  Log) plus one. Never reuse an id, also after the item is answered: the
  dashboard links the Log lines and the replies by it. `<type>` is one word:
  `deploy`, `decision`, `question`, `permission`, `review`, or `other`.
- `<the ask>` names the ticket or the project it belongs to, and has no
  link. `<where>` is the full URL, starting with `https://` (the dashboard
  turns it into a button), a path, or `none`.
- Under each item, three indented lines, one or two sentences each, with
  the ids and numbers that matter, so the user can answer from the
  dashboard: `Why:` (what happened and why it needs the user),
  `Recommendation:` (what you recommend, or "none"), and
  `After your answer:` (what you do next). In `pt-BR`: `Por quê:`,
  `Recomendação:`, `Depois da resposta:`.
- A message that starts with `Re: a<N> · ` comes from the dashboard. It is
  the user's answer to item `a<N>`: act on it as if the user typed it here.
- When the user answers, move the item, with its three lines, to
  `## Answered`, and add a fourth line `Answer: <time> · <what the user said
  or did>` (`Resposta:` in `pt-BR`). Keep the last 20 answered items.
- Add a Log line `needs_you a<N>: <the ask>` when you add an item, and
  `answered a<N>: <the answer>` when the user answers it. Take the time from
  `date +%FT%T%z`.

## Parent-owned decisions

The primary agent retains ownership of major architecture, authentication,
authorization, trust boundaries, financial logic, risky migrations,
concurrency, distributed behavior, caching consistency, queues, events,
external integrations, public contracts, backward compatibility,
performance-sensitive systems, infrastructure, deployment, data integrity,
destructive operations, and complex state synchronization.

The implementer may execute an approved plan in these areas but must escalate
missing, contradictory, or unsafe decisions instead of improvising.

## Cost and context discipline

- Reuse established context and repository planning artifacts.
- Pass concise but complete handoffs.
- Do not ask workers to rediscover architecture unnecessarily.
- Do not duplicate tasks or use parallel write-heavy agents.
- Keep reports limited to changes, validation, blockers, deviations, and
  material findings.
- Reserve the primary agent's reasoning for investigation, architecture,
  ambiguity, difficult debugging, review, risk analysis, and acceptance.
- Token efficiency never justifies skipping correctness or validation, and
  never justifies absorbing a delegated step into the parent.

## Observability

Whenever work is delegated:

- Use the configured custom agent by its exact name.
- Make delegation visible through normal subagent activity.
- Do not silently perform delegated test writing, implementation,
  verification, or publication work in the parent.
- Identify which agent performed the work after it returns.
- Inspect the actual diff rather than trusting its summary.
- Never report a change as verified without a `opus-xhigh-evidence-verifier` run
  behind it. "I checked it myself" is not a verification result, and neither
  is a passing test suite.
