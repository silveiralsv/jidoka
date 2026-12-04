---
name: auto-intake
description: The score rubric and the veto window of the jidoka line (v2). The opus-high-planner agent loads it to check the auto-intake gates, score each plan from 0 to 10, and decide whether the work order runs without the user's approval (score 8 or more, no criterion at 0, after a 10-minute veto window). The user still approves the pull request. In a CTO session, `/auto-intake --watch <source>` makes the CTO pick, by itself, the TODO tickets assigned to the user and open a Planner for each. Use when the Planner scores a plan, or when the user says "/auto-intake", "auto intake", "deixa o CTO pegar os tickets sozinho", or "auto mode nesse ticket". Never start the watch on your own initiative.
---

# Auto-intake

Two sessions use this skill:

- The Planner (`opus-high-planner`) checks the gates, scores the plan, and
  runs the veto window. Every v2 work order gets a score.
- The CTO runs the watch, when the user asks for it.

## Gates

The Planner checks all gates. When in doubt on a gate, the answer is no.

- **A. Still yours?** The ticket is assigned to the user. No: someone else
  took it. The Planner asks the user before it plans.
- **B. Fix still missing?** No pull request or commit already fixes it.
  Check the ticket's links, `gh pr list --search <TICKET> --state all`, and
  `git -C <repo> log --all --oneline --grep <TICKET>`. No: the work order
  gets a Lead in verify mode (`Auto-intake: verify <url>`). It verifies the
  existing fix and never opens a competing pull request.
- **1. Clear goal?** From the ticket alone, you can write the problem and the
  solution that the reporter wants. A bug states the expected result, what
  happens, the trigger, and the environment.
- **2. Reproduces?** Bugs only. The step 2 reproduction says Reproduced.
- **3. Bounded impact?** `T8` of the plan names who uses the changed code
  today, the worst failure, how to revert, and the regression set. Prove the
  bound by running code: a flag query that shows the flag off in
  production, a count that shows that no user has it, or a `git grep` of
  the callers that the regression set covers. Do not try to prove the
  change itself, which does not exist yet.
- **4. Blast radius not red?** The class follows who already uses the code
  that changes, not the topic: a new auth check is not red by itself.
  - **Red** (no): it changes how existing users sign in or what they may do
    (login, session, tokens, identity provider, existing roles or
    permissions, middleware on every request or response); a migration that
    changes or fills existing rows (backfill, `NOT NULL`, drop, rename);
    billing or money; email, SMS, or webhooks to real recipients; external
    or production configuration (DNS, providers, an env var that must exist
    before the deploy); production data; more than one system that must
    deploy in order; or an area that the brief marks risky.
  - **Yellow** (yes, with the regression rule): auth or permissions for a
    new surface (route, page, endpoint) behind a flag that is off in
    production, or that no user has today; a security fix that restricts
    one route or check (owner, scope, allowlist) of existing flows; an
    additive schema change without a backfill; a change to a shared
    component whose callers are listed. Regression rule: the evidence
    verifier compares main and the branch for each existing persona on the
    regression set. A difference that the plan does not ask for stops the
    work order before the pull request (the Lead asks the user).
  - **Green** (yes): everything else.
- **5. No product decisions?** `5. Decisions for you` has no product
  decision: UX, copy, policy, who may do what, cost, or a question for
  someone outside the team. The Planner settles technical choices itself,
  and writes the reason in `## Decisions`. Following the ticket or the spec
  is not a decision.

The user can relax the gates for a ticket or a project, for example
"everything is behind a feature flag, accept the recommendations, keep
going". Write the user's words in each state file's `## Decisions`, and
apply them at each gate. A waiver covers only what the user names.

## Score

Five criteria, 0 to 2 points each, from the gates above.

| Criterion | 2 | 1 | 0 |
| --- | --- | --- | --- |
| `clear-goal` (gate 1) | Problem and solution are in the ticket | One assumption | The ticket does not say what it wants |
| `finish-line` | Every AC has a value and an owner | One AC without a value | Several |
| `bounded-impact` (gate 3) | Regression set named and run | Callers listed, not run | Unknown |
| `blast-radius` (gate 4) | Green | Yellow | Red |
| `no-product-decision` (gate 5) | None | Recommendation taken under `accept: recommendations` | Open decision |

- A bug that does not reproduce (gate 2) scores 0 on `clear-goal`.
- With `Accept: recommendations` in the brief, the Planner takes its own
  recommendation for each product decision and lists it under
  `## Decisions taken` in the plan. That criterion scores 1.
- When in doubt, give the lower value.
- Write one line per criterion under `## Score` in the state file:
  `- <criterion> <points>: <one line>`. The `blast-radius` line starts with
  the class: `- blast-radius 1: yellow · <one line>`.

**Auto** means a score of 8 or more and no criterion at 0. A red blast radius
never runs on its own, whatever the score. Every other plan waits for the
user.

Auto applies to a single work order and to a parent (its approval approves
all its children). A Lead's deviation from the plan always goes to the user.

## Veto window

For an auto plan only. The Planner:

1. Adds the Log line `veto window open until <time + 10 min>` and keeps
   `status: planning`.
2. Starts `sleep 600` in the background (Bash with `run_in_background`) and
   ends the turn. Never use a scheduler job.
3. On `STOP` (sent from the dashboard or typed in the Planner's tab): the
   window closes. Set `waiting_approval`, add the Log line
   `stopped by the user`, and wait for the user as for a lower score.
4. When the sleep ends and no `STOP` came: the plan is approved. The Log
   line is `auto-approved after the veto window`.

The user still approves the pull request. Never merge.

## Watch (CTO)

Runs only in a CTO session (`role=cto` on `$HC_TERMINAL_ID`). If it is not
one, say that `/jidoka` must run first, and stop.

- `/auto-intake --watch <source>`: every 15 minutes, list the tickets in the
  TODO state of `<source>` (a Linear team or view, a Shortcut workflow, or a
  GitHub repository) that are assigned to the user. For each one that has
  no state file yet, do the `jidoka` intake: it opens a Planner. Use the
  session scheduler (for example `CronCreate`), and arm it again when it
  expires. Never block in a wait loop.
- `/auto-intake <TICKET> ...`: the same as giving the tickets to the CTO.
- `/auto-intake --accept-recommendations <TICKET> ...`: as above, and add
  `Accept: recommendations` to each Planner brief.
- `/auto-intake off`: stop the watch.
- `/auto-intake status`: list the work orders of this space with their
  score and status.

Take only tickets assigned to the user. The watch does not survive a CTO
restart: after `/jidoka`, run `/auto-intake --watch` again if the user wants
it.
