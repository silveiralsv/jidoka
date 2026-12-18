---
kind: ticket | project | epic | parent-ticket
ticket: <TICKET or project id>
title: <title>
url: <URL>
status: plan_ready
updated: <date +%FT%T%z>
goal: "[[goal]]"
---

# Plan · [<TICKET>](<url>)

## A · Summary for you

### 1. The problem

<two to four sentences: what is wrong or missing today, for whom, the effect. Product words.>

### 2. What the ticket asks

<who wrote it, and what they ask, close to their words, as bullets. Say so when it proposes no solution.>

### 3. What we will do

- <two to five bullets>

<"Same as the ticket", or each difference and why.>

### 4. Before and after

| What | Today | After |
| --- | --- | --- |
| <screen, file, or behavior> | <today> | <after> |

### 5. Decisions for you

> [!question] <decision>
> <context>
> **I recommend:** <recommendation>

<Or "None".>

### 6. Finish line

| ID | Req. | Finish line | Proven by |
| --- | --- | --- | --- |
| [[goal#02 Acceptance criteria\|AC1]] | [[goal#^rf1\|RF1]] | <proof = value> | <who> |

<n criteria, n requirements covered.>

> [!danger] Obstacles
> Out: <…> · Forbidden: <…> · Do not touch: <…>

### Goal changes

<Only when the code changed the goal: each new or changed RF, RNF, AC, or obstacle, marked 🆕 in goal.md, and why. Otherwise omit this heading.>

---

## B · Tickets

<Only in the plan of a project, an epic, or a ticket that is split into tickets. Omit in the plan of one ticket.>

| # | What | Repo | Closes | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| P1 | <title> | `<repo>` | [[goal#02 Acceptance criteria\|AC1, AC2]] | — | 📝 proposed |

### Deviations

<Tickets that left the approved plan write here, one callout each.>

---

## C · Technical plan

### T1 · Files before × after
### T2 · Modules
<API module (the contract callers use) × implementation module.>
### T3 · Contracts
### T4 · Tests, per criterion
<Safety net for the code that changes; each new test names the AC it proves.>
### T5 · Edges and failures
### T6 · Assumptions
### T7 · Validation
### T8 · Risks and worktree

<Every section is present, in this order. An empty one says "Nothing".>
