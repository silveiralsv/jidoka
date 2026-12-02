# jidoka

![jidoka](./assets/jidoka.png)

> **自働化 — automation with a human touch.** Agents do the work. They stop at the first abnormality and call a human. You approve the plan and the pull request of every ticket, and the design of front-end tickets.

A Claude Code workflow for shipping tickets with a team of agents. One CTO session runs the line, one Lead session owns each ticket, and five subagent workers draw the design, write the tests, the code, the evidence, and the pull request.

Install it by copying [INSTALL.md](./INSTALL.md) into Claude Code and following the prompt.

## Why the name

Jidoka is one of the two pillars of the [Toyota Production System](https://en.wikipedia.org/wiki/Toyota_Production_System), next to Just-in-Time. It starts with Sakichi Toyoda's automatic loom, which stopped by itself when a thread broke. Because the machine stopped on a defect instead of producing bad cloth, one operator could watch many looms. Taiichi Ohno later made the idea a rule of the whole line: a machine or a worker that sees a problem stops the line and calls for help.

This repository applies the same idea to software. It is a small homage to the people on the Toyota line, and it has no affiliation with Toyota.

| Toyota Production System | In this workflow |
| --- | --- |
| **Jidoka**: the machine stops on a defect and calls a human. | A Lead stops at the plan gate, at a failed check, or at a blocker, and waits for you. |
| **Andon**: the cord or board that signals for help. | The CTO relays every plan and blocker, tells you every 30 minutes whether it needs you, and the `cto-board` shows it live. |
| **Genchi genbutsu**: go and see for yourself. | The evidence verifier runs the app and captures screenshots and logs. A green test run alone is not proof. |
| **Poka-yoke**: mistake-proofing. | Tests come before the code, the implementer may not edit them, and `auto-intake` gates keep risky tickets with you. |

## How it works

```mermaid
flowchart LR
  you([You]) -->|tickets| cto[CTO]
  cto -->|one tab per ticket| lead[Lead]
  lead --> design[paper-designer] --> tdd[tdd-expert] --> impl[implementer] --> verify[evidence-verifier] --> pr[pr-writer]
```

Run `/jidoka` in a Herdr tab. That session becomes the CTO of the space. The work has three levels, no more:

1. **CTO**: one session per Herdr space, started with `/jidoka`. It takes tickets, opens one Lead tab per ticket, keeps the queue and the status board, checks for conflicts between tickets, and relays each plan and blocker to you. It never reviews code. What it needs from you that is not a Lead's (a deploy to approve, a decision) also goes in its asks file, `~/claude-workflows/CTO-<repo>/state.md`, so the board and the dashboard show it.
2. **Lead**: one session per ticket, in its own tab. It runs `orchestrated-development` and owns the ticket from plan to merged pull request.
3. **Workers**: five subagents. The Lead calls them; they never get a tab.

Inside each Lead, `orchestrated-development` runs the line:

1. **Understand, no code.** The Lead reads the ticket, its parent, comments, docs, and screens, alone. It does not ask you questions: doubts become written assumptions, and only product decisions or actions that are hard to undo come to you, at a gate. For a bug, `opus-xhigh-evidence-verifier` first reproduces it twice, without forcing the symptom.
2. The Lead writes the finish line in `goal.md`: requirements (functional `RF`, non-functional `RNF`), acceptance criteria (`AC`, each with what is measured, the passing value, and who proves it), obstacles in three kinds (out of scope, forbidden approach, forbidden area), and the design mode (`none`, `adjust`, or `new`).
3. For a front-end ticket, `opus-medium-paper-designer` draws the screen in Paper before any code, as a before × after on a new draft page (`Rascunho · <TICKET> · <title>`) of the Paper file named like the repository (lowercase, spaces as hyphens). Existing pages stay as they are. In `adjust` mode the current screen is the reference; only `new` mode draws three low-fidelity options.
4. **Design gate** (front-end only). You approve `goal.md` and the design. Iteration happens in Paper, not in code.
5. **Architect, with code.** The Lead reads the code and writes the plan: a summary for you (six items, the last one the finish line), then the technical plan `T1`–`T8` in a fixed order (files before × after, modules, contracts, tests per criterion, edges, assumptions, validation, risks). The code can refine the goal; a change to the goal is marked 🆕 and comes to you.
6. **Plan gate.** You approve the plan.
7. `opus-xhigh-tdd-expert` writes the unit tests first, through the API module: tests that pass for the existing code the plan changes, and tests that fail for each criterion, named by its `AC` id.
8. `opus-xhigh-implementer` implements the plan until all those tests pass, without editing them, and builds the screen as the approved design shows it.
9. The Lead reviews the actual diff: no obstacle crossed, module boundaries kept. It sends substantive fixes back to the same implementer.
10. `opus-xhigh-evidence-verifier` runs both test groups, then runs the app locally, measures each criterion against its passing value, checks each obstacle, compares the screen with the design, and captures screenshot and log evidence. For a bug, it runs the scenario twice, and the bug must show in neither try.
11. The Lead accepts the work against that evidence.
12. `sonnet-pr-writer` creates the branch, commit, push, and pull request, with a before × after.
13. **Pull-request gate.** You approve the pull request.
14. **Promote** (front-end only, after the merge). You choose to copy the draft into the official Paper pages, or to keep it as the record of the decision.

### Goal and plan in Obsidian

With `JIDOKA_VAULT` set to an Obsidian vault, the Lead writes `goal.md` and `plan.md` there, in `<repo>/Tickets/<TICKET>-<title>/` (or `<repo>/Projects/<title>/` for a project or an epic), and links them from `~/claude-workflows/<TICKET>/`, so the agents read the same paths. Requirements and criteria link to each other, and the CTO board's "Abrir plano" and "Abrir goal" open the notes in Obsidian. `JIDOKA_LANGUAGE` (`en` by default, or `pt-BR`) sets the language of their headings. Without a vault, both are plain files, as before. Templates: [`templates/`](./skills/orchestrated-development/templates/).

### Parents and children

A Linear project, a Shortcut epic, or a large ticket split into children is a parent. The goal and the plan belong to the parent, written from its description. Its plan adds `B · Tickets`: each child, the criteria it closes, and its dependencies. When the parent has no tickets yet, the split comes as a proposal, and the Lead creates the tickets after your approval. You approve the parent once; each child then skips the plan gate and comes back to you only on a deviation (a new criterion, an obstacle to cross, a product decision, or a contract change between children). The pull-request gate stays for every child.

Small mechanical changes can stay in the Lead when delegation would cost more than the work.

After the pull request opens, the Lead waits with [`pr-watch.sh`](./skills/orchestrated-development/pr-watch.sh), a read-only script that uses no tokens while it waits and wakes the Lead only when the pull request changes. After the merge, the CTO runs [`worktree-sweep.sh`](./skills/jidoka/worktree-sweep.sh): it removes each worktree whose pull request is merged, and its local branch, and keeps any worktree with changes, unmerged commits, or a running process.

### Auto-intake (optional)

In a CTO session, [`auto-intake`](./skills/auto-intake/SKILL.md) runs tickets without you at the plan gate. `/auto-intake <TICKET> ...` takes the tickets you pick; `/auto-intake --watch <source>` picks the TODO tickets assigned to you.

Each ticket passes a set of gates (still yours, no existing fix, clear goal, reproduces, bounded impact, blast radius not red, no product decisions) and a 10-minute veto window. The blast radius follows who already uses the changed code, not the topic:

- **Red** (existing users' auth, migrations of existing rows, billing, real emails, production config) goes to you.
- **Yellow** (new surfaces behind an off flag, narrow security fixes, additive schema) runs alone, with a main-vs-branch regression for every existing persona.
- **Green** runs alone.

Any no sends the plan to you as usual. You still approve every pull request.

### CTO board (optional)

The [`cto-board`](./herdr/mods/cto-board/main.js) Herdr mod opens beside the CTO chat and shows the board live: what needs you, each Lead's stage, the queue, and recent activity from the state files. It is read-only.

### Dashboard (optional)

[`dashboard/`](./dashboard) is a local web app for all CTOs at once: auto-intake × plans that stopped for you, why they stopped, the plans in the vault (they open in Obsidian), your open pull requests with CI and review, the token usage and its list-price cost per agent, CTO, skill, model and ticket, and the merged `## Log` of every `state.md`. It is in English and Brazilian Portuguese, and it refreshes itself every 10 seconds.

It only reads: the `state.md` files, the vault, `hc`, `gh`, and the Claude Code transcripts in `~/.claude*/projects`. It never calls a model or the Anthropic API, it writes nothing, and it listens only on `127.0.0.1:4400`. The cost is an estimate at list price, not your bill. See [INSTALL.md](./INSTALL.md#dashboard-optional) to run it.

## Contents

```text
agents/
  opus-medium-paper-designer.md     the design in Paper, before any code (latest Opus, effort medium; high in new mode)
  opus-xhigh-tdd-expert.md          tests first, and only tests (latest Opus, effort high)
  opus-xhigh-implementer.md         the only write-heavy worker (latest Opus, effort xhigh)
  opus-xhigh-evidence-verifier.md   runs the app, captures evidence, never edits source (latest Opus, effort xhigh)
  sonnet-pr-writer.md               branch, commit, push, pull request (Sonnet, effort medium)
skills/
  jidoka/                           /jidoka: one CTO per Herdr space, one Lead per ticket
    SKILL.md
    worktree-sweep.sh
  orchestrated-development/         the line inside each Lead
    SKILL.md
    pr-watch.sh
  auto-intake/                      the CTO approves plans itself when every gate says yes
    SKILL.md
  ste-explain/                      plans and explanations in ASD-STE100 Simplified Technical English
    SKILL.md
herdr/
  mods/
    cto-board/                      live board pane for the CTO
dashboard/                          local web dashboard of all CTOs (Next.js, read-only)
INSTALL.md
```

Verification evidence goes to `~/claude-workflows/<ticket-id-or-slug>/evidences`, outside every repository, so it can never be committed into a pull request.

The primary model is whatever the Claude Code session runs. Each subagent pins its own model and reasoning effort in its frontmatter. Under a CTO, Leads run at effort `high`. The agent names keep `xhigh` so that running sessions keep working.

## Requirements

- [Claude Code](https://code.claude.com/docs).
- The Paper MCP server, for front-end tickets. Without it, the Lead skips the design step.
- Optional: an [Obsidian](https://obsidian.md) vault in `JIDOKA_VAULT`, to read goals and plans as linked notes.
- [GitHub CLI](https://cli.github.com/) (`gh`), for pull requests, `pr-watch.sh`, and `worktree-sweep.sh`.
- herdr-core (`hc`), the runtime behind the Herdr app. Only `/jidoka` needs it; `orchestrated-development` works alone without it.

## Installation model

The installer creates links only for files owned by this repository:

```text
~/.claude/skills/orchestrated-development
~/.claude/skills/jidoka
~/.claude/skills/auto-intake
~/.claude/skills/ste-explain
~/.claude/agents/opus-medium-paper-designer.md
~/.claude/agents/opus-xhigh-tdd-expert.md
~/.claude/agents/opus-xhigh-implementer.md
~/.claude/agents/opus-xhigh-evidence-verifier.md
~/.claude/agents/sonnet-pr-writer.md
~/.config/herdr-app/mods/cto-board     (only when Herdr is installed)
```

It does not link or replace the whole `~/.claude` directory, so authentication, history, settings, memory, other agents, and other skills stay as they are.

See the Anthropic documentation for [skills](https://code.claude.com/docs/en/skills) and [subagents](https://code.claude.com/docs/en/sub-agents).
