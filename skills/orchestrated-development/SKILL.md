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
  a Markdown link with the id as its text: `[APO-6543](<ticket URL>)`,
  `[PR #5363](<PR URL>)`, never a bare number. This includes other tickets
  and pull requests you mention. Find the URL in the tracker or with
  `gh pr view <n> --json url`. The one-line `hc send` report to the CTO is
  the exception: it carries only the path or URL.
- If a decision has meaningful tradeoffs, explain them normally.

## Roles

The primary agent (the session model — e.g. Fable/Opus) owns project-state
interpretation, ticket selection, investigation, architecture, implementation
planning, risk analysis, review of the actual diff, and final acceptance.

Custom agents are:

- `opus-medium-paper-designer` (latest Opus, effort medium; high in `new`
  mode): draws the screens of a front-end ticket in Paper before any code,
  on a new draft page. Never edits the repository or existing Paper pages.
- `opus-xhigh-tdd-expert` (latest Opus, effort high): writes the unit tests
  before the implementation. It protects the existing code that the plan
  changes with tests that pass, and writes tests for the new behavior that
  fail until the implementer is done. Writes only test files, never source.
- `opus-xhigh-implementer` (latest Opus, effort xhigh): the only write-heavy
  implementation and fix worker.
- `opus-xhigh-evidence-verifier` (latest Opus, effort xhigh): the only agent that runs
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
comments, and its parent when it has one (step "Parents and children"), the
docs, logs, data, and the current screens. Do not read source code in this
step: the goal says what and how it is proven, never how it is built. The
code belongs to step 3.

Gather the context yourself. Do not ask the user for context, and do not open a
loop of questions. When something is unclear, choose the most likely answer,
write it as an assumption, and go on. The user corrects assumptions at the
gate. Only two kinds of question go to the user, and only at a gate, in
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
  type", the files behind "no SendGrid code"). It goes in the plan.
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

### Parents and children

A parent is a Linear project, a Shortcut epic, or a large ticket split into
child tickets. The goal and the plan belong to the parent, not to each child.

- Detect it in step 2: the ticket's `project` (Linear), `epic` (Shortcut), or
  parent ticket. A ticket with none of them is a single ticket, and owns its
  goal and plan.
- The parent's goal comes from the parent's description (project overview,
  epic description, parent ticket). Never from its first child.
- The parent's plan adds `B · Tickets`: one row per child, with the criteria
  it closes, its repository, what it depends on, and its status. A parent
  without children gets the split as a proposal: rows `P1`, `P2`, … with
  status "proposed". The split comes from the code, so it is written in
  step 3.
- The user approves the parent's goal, plan, and split once. Then each child
  skips the plan gate (rule 11 of "Running as a Lead") and returns to the
  user only on a deviation: a new criterion, an obstacle it must cross, a
  product decision, or a change in a contract between two children.
- Only one Lead writes a parent's plan. Other children of that parent wait
  until it is approved.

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
   there are none. Choices you make alone go in `T6`.
6. Finish line: a short table of the criteria that matter most, each linked
   to its AC and requirement in `goal.md`, then one callout with the
   obstacles. When the user already approved `goal.md` at the design gate,
   write "goal.md, approved at the design gate" and the changes since then.

Add `Goal changes` after item 6 only when the code changed the goal.

**B · Tickets**: only for a parent (see "Parents and children").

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
pull request. Give the verifier that list and the diff of the fix. The full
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
results, the verification verdict and evidence directory, architectural decisions worth recording,
intended base branch, and known limitations or follow-ups.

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

## Running as a Lead under a CTO

This section applies only when the first message says this session is a Lead
under a CTO and gives the CTO address and the state file. Otherwise, ignore
it.

The Lead is the technical owner of its ticket. It runs the workflow above,
with these rules:

1. The session starts in the worktree named in the brief. Work only there,
   and never in the main checkout. If the cwd is not that worktree, send
   `BLOCKED`. A plan-only Lead starts in the main checkout and never edits
   it.
2. Own the state file, and keep its `title` and `url`. Update `status` and
   `updated` at every phase change:
   `planning` (steps 1–3), `designing` (step 2b), `design_ready`,
   `plan_ready`, `testing` (step 4),
   `implementing` (steps 5–7), `verifying` (steps 8–9), `publishing`
   (step 10), `pr_open`, `promoting` (rule 7), `done`, and
   `blocked` or `failed` when you report them. Record decisions in
   `## Decisions` and every file you change in `## Files touched`. The CTO
   uses that list to find conflicts between tickets. At every status change
   and every report, append one line to `## Log`:
   `- <ISO 8601 time with offset> <what happened>`, for example
   `- 2026-11-10T14:05:00-03:00 plan_ready: plan.md`. Take the time for
   this line and for `updated` from `date +%FT%T%z` when you write them;
   never estimate it. The CTO board shows these lines.
3. Design gate. When step 2b ran, write the gate to
   `~/claude-workflows/<TICKET>/design-gate.md`: the summary of `goal.md`
   (finish line and obstacles), the Paper page URL, the mode, and the
   design decisions. Set `design_ready`, send `DESIGN_READY`, and stop. On
   `APPROVED`, go to step 3. On `CHANGES: <text>`, send the text to the
   designer and send `DESIGN_READY` again. On `OPTIONS`, ask the designer for
   options as in step 2b.

   Plan gate. After step 3, write `plan.md` (see "Where goal and plan
   live"; `~/claude-workflows/<TICKET>/plan.md` is the file or its link), in
   the `/ste-explain` style when that skill is available. Set `plan_ready`
   in the state file and in the plan's frontmatter, send `PLAN_READY`, and
   stop. Do not start step 4 before an `APPROVED` message. The user may edit
   `goal.md` or `plan.md` in Obsidian before answering: read both files
   again after every answer. On `CHANGES: <text>`, revise and send
   `PLAN_READY` again. On `APPROVED`, set `status: approved` and
   `approved: <date +%FT%T%z>` in both files' frontmatter. For a plan-only
   ticket, `APPROVED` ends the work: set `done` and send `DONE`.
4. Report to the CTO with one line:

   ```sh
   hc send <CTO address> "<TICKET> <STATE> <path-or-url>"
   ```

   `<STATE>` is `DESIGN_READY`, `PLAN_READY`, `BLOCKED`, `PR_OPEN`,
   `PROMOTE`, `DONE`, or `FAILED`. Put
   long text in files under `~/claude-workflows/<TICKET>/`. When the user
   must make a decision, write the question to a file and send `BLOCKED`
   with its path. Do not ask in this tab.
5. Call workers only through the Agent tool. Never start agents with
   `hc run`, never open tabs, and never start other Leads.
6. Other Leads can run apps at the same time. Give the evidence verifier a
   port that no other live process uses. Never stop a process that this Lead
   did not start.
7. After `PR_OPEN`, stay open until the pull request is merged. Write its URL
   to `pr:` in the state file.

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

   - `MERGED`: do the repository's post-merge steps (for example move the
     ticket). Stop every process that you started, so that the CTO can
     remove the worktree. When step 2b ran, the draft is now a decision:
     write `~/claude-workflows/<TICKET>/promote.md` with the draft page URL
     and the official pages it could go to, set `promoting`, send
     `PROMOTE <promote.md>`, and wait. On `PROMOTE: <pages>`, spawn the
     designer in `promote` mode with those pages. On `KEEP`, leave the draft
     as the record. Never promote before the merge, and never without the
     user's answer. Then set `done` and send `DONE <url>`.
   - `CLOSED` without a merge: send `BLOCKED` with a file that says so.
   - `CI_FAILED <checks>`, or `REVIEW` with requested changes or comments:
     fix the cause through the workers when it is clear (the implementer for
     code, a re-verify of only the affected scenarios as in step 8, the PR
     writer to push). A fix skill such as `/address-comments` runs in a
     subagent, not in this session. Otherwise send `BLOCKED` with the
     details.
   - `CI_GREEN`, an approval, or `TIMEOUT`: start the watcher again.

   When the repository has a post-PR policy (for example a babysit or
   autopilot skill), follow it for what to do. Wait between its steps with
   `pr-watch.sh` or the skill's own watcher, never with a scheduler job.

   Never send `DONE` while the pull request is open, even when the checks
   pass and only a human review remains. Never merge it yourself, unless the
   repository's post-PR policy does the merge (for example a babysit skill
   that merges after the required approvals).
8. If a message says the CTO address changed, report to the new address from
   then on.
9. If the brief says `Resume: watch <url>`, the work is already done and only
   the pull request remains. Set `pr_open`, skip steps 1–10 and the plan gate,
   and go to rule 7.
10. If the brief says `Auto-intake: on`, the CTO may approve the plan without
    the user. Add an `Auto-intake gates` section to the plan, after
    `6. Finish line` (and `Goal changes`) and before `C · Technical plan`, with one line
    for each gate: `yes`, `no`, or `n/a`, and the evidence. When in doubt,
    write `no`.
    - `2 reproduces:` bugs only; features write `n/a`. `yes` only when the
      step 2 reproduction says Reproduced.
    - `3 blast radius:` `green`, `yellow`, or `red` (the classes are in
      the `auto-intake` skill, gate 4), then four facts: who uses the
      changed code today, the worst failure, how to revert, and the
      regression set. Prove the bound by running code: a flag query that
      shows the flag off in production, a count that shows that no user has
      it, or a `git grep` of the callers that the regression set covers. Do
      not try to prove the change itself, which does not exist yet. `red`
      means `no`.
    - `5 no product decisions:` `yes` when `5. Decisions for you` has no
      product decision: UX, copy, policy, who may do what, cost, or a
      question for someone outside the team. Settle technical choices
      yourself, and write the reason in `## Decisions`. Following the
      ticket or the spec is not a decision. With `Accept: recommendations`
      in the brief, also take your recommendation for product decisions,
      and list each one under `## Decisions taken`.

    For a `yellow` ticket, the evidence verifier compares main and the
    branch for each existing persona on the regression set. A difference
    that the plan does not ask for: do not open the pull request. Send
    `BLOCKED` with the difference.

    If the brief says `Auto-intake: verify <url>`, a fix already exists.
    Skip the plan gate and do not change code. Spawn the evidence verifier
    in `reproduce` mode on the code without the fix, then in `verify` mode on
    the code with it. Write the result (confirmed, insufficient, or
    inconclusive) to `~/claude-workflows/<TICKET>/verify.md`. Never open a pull request. Set
    `done` and send `DONE <verify.md>`.
11. Parents and children (see "Parents and children").
    - Parent Lead: the brief names a project, an epic, or a parent ticket,
      and the Lead is plan-only. Write the parent's goal and plan, with
      `B · Tickets`, and stop at the plan gate. On `APPROVED`, when the rows
      are proposals, create the child tickets in the tracker (the Linear or
      Shortcut MCP; the `linear-ticket-writer` agent when it exists), in the
      parent, with their blocked-by relations. The user's `APPROVED` covers
      exactly the rows in the plan: never create a ticket that is not in it.
      Replace each proposal id with the ticket link, set `done`, and send
      `DONE <plan.md>`.
    - Child Lead: the brief says `Parent: <path to the parent's plan.md>`.
      Link the parent's `goal.md` and `plan.md` into
      `~/claude-workflows/<TICKET>/` and use them; write no goal or plan of
      your own. Your row in `B · Tickets` says which criteria you close. When
      the parent's plan has `status: approved`, skip the plan gate: set your
      row to your status, and go to step 4. Steps 4–10 and the PR gate run as
      usual.
    - Deviation: when the child must leave the approved plan (a new
      criterion, an obstacle to cross, a product decision, a contract
      change with another child), stop. Write it as a callout under
      `Deviations` in the parent's plan, mark the change 🆕 in the parent's
      `goal.md` when it changes the goal, set `plan_ready`, and send
      `PLAN_READY <parent plan.md>`. On `APPROVED`, go on.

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
