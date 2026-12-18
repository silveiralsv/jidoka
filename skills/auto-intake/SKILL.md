---
name: auto-intake
description: The score rubric and the veto window of the jidoka line (v2). The opus-high-planner agent loads it to check the auto-intake gates, score each plan from 0 to 10, and decide whether the work order runs without the user's approval (only with `Auto-intake: on` in the Planner's brief: score 8 or more, no criterion at 0, after a 10-minute veto window). The user still approves the pull request. The watch is not a session command: the jidoka scheduler runs it for each client whose `autoIntake` setting is on, and opens a Planner for each TODO ticket assigned to the user that has no project (or a closed project plan); a ticket whose project has an open plan record becomes a `ready` work order with `plan:` and no Planner, and a ticket whose project has no plan record waits as `project_without_plan`. Use when the Planner scores a plan, or when the user says "/auto-intake", "auto intake", or "auto mode nesse ticket".
---

# Auto-intake

The Planner (`opus-high-planner`) uses this skill. It checks the gates,
scores the plan, and runs the veto window. Every v2 work order gets a score.
The jidoka scheduler runs the watch.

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

**Auto** means `Auto-intake: on` in the Planner's brief, a score of 8 or
more, and no criterion at 0. A red blast radius never runs on its own,
whatever the score. Every other plan waits for the user.

Auto applies to every plan that a Planner writes. When the plan splits the
ticket, its approval approves every ticket of the split. A ticket whose
project has an open plan record gets no Planner and no score: the user
approved its plan when the plan was registered. A Lead's deviation from the
plan always goes to the user.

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

## Watch

The jidoka scheduler runs the watch, for each client whose `autoIntake`
setting is on. Every 15 minutes it lists the TODO tickets assigned to the
user. For each one that has no state file yet:

- No parent ticket, project, or epic, or one whose plan record is closed:
  it opens a Planner with `Auto-intake: on` in the brief, at most 3 per
  pass.
- A parent ticket, project, or epic with an open plan record: no Planner
  and no score. It writes the ticket as a `ready` work order with
  `plan: <PLAN>`. The ticket follows the same queue as every ticket:
  priority, `depends_on`, the board's places, and the account's limit.
- A project with no plan record: no Planner. It writes the ticket as a
  `ready` work order with `plan:` set to the plan id the project would
  have. The ticket waits with the reason `project_without_plan` until the
  user registers the plan (`register-plan`), or chooses "plan only this
  ticket".

There are no `/auto-intake --watch` commands in a session.
