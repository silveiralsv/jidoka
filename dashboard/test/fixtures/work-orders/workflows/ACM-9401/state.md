---
ticket: ACM-9401
title: "Billing: round the invoice totals"
url: https://linear.app/example/issue/ACM-9401/billing-round-the-invoice-totals
type: bug
kind: work_order
shape: single
parent: none
depends_on: none
score: 9
planner: planner-acm-9401
lead: lead-acm-9401
space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9
repo: /Users/dev/www/app-gama
worktree: /Users/dev/www/app-gama-acm-9401
pr: none
status: implementing
updated: 2026-12-01T14:00:00-0300
---

## Score

- clear-goal 2: the ticket names the wrong total and the expected one
- finish-line 2: every AC has a value and an owner
- bounded-impact 1: callers of the invoice total listed, not run
- blast-radius 2: green · one function, no schema change
- no-product-decision 2: none

## Planned files

- services/billing/src/invoice/total.ts
- services/billing/src/invoice/total.spec.ts

## Needs you

## Answered

## Files touched

- services/billing/src/invoice/total.ts

## Log

- 2026-12-01T09:00:00-0300 planning: Planner started
- 2026-12-01T10:00:00-0300 score 9: auto-intake veto window open
- 2026-12-01T10:15:00-0300 ready: auto-approved after the veto window
- 2026-12-01T11:00:00-0300 testing: Lead started, TDD expert next
- 2026-12-01T14:00:00-0300 implementing: tests accepted (3 new)
