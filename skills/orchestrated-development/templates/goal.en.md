---
kind: ticket | project | epic | parent-ticket
ticket: <TICKET or project id>
title: <title>
url: <ticket, project, or epic URL>
source: <where the goal comes from: the ticket description, the project description>
design: none | adjust | new
status: planning
updated: <date +%FT%T%z>
plan: "[[plan]]"
---

# Finish line · [<TICKET>](<url>)

## 01 Requirements

What the ticket asks. No proof here: the proof goes in the criteria.

### Functional

- **RF1** <one behavior, in product words>. ^rf1

### Non-functional

- **RNF1** <quality: performance, security, accessibility, compatibility>. ^rnf1

## 02 Acceptance criteria

Each criterion points to a requirement and says where its finish line is.

| ID | Req. | Criterion · given, when, then | Finish line · proof and value | Proven by |
| --- | --- | --- | --- | --- |
| AC1 | [[#^rf1\|RF1]] | Given <state>, when <action>, then <result> | <what is measured> **= <passing value>** | TDD \| Verifier \| Review |

> [!note] Rules
> **Finish line** = what is measured, the value that passes, and who measures it. A criterion without a value or an owner goes back to the Lead.
> **Coverage**: every requirement has at least one criterion.

## 03 Obstacles

What the work must not do. The diff review checks each one.

> [!warning] Out of scope
> A valid request, but not for this ticket.
> - <item>

> [!danger] Forbidden approach
> How not to solve it, and why.
> - <item>: <why>

> [!danger] Forbidden area
> Where the diff must not touch.
> - `<path or module>`

> [!success] Done when
> Every criterion has its proof at the passing value and no obstacle was crossed.
