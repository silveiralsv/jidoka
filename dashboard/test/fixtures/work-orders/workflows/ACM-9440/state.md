---
ticket: ACM-9440
title: "Login: lock the account after five failed attempts"
url: https://linear.app/example/issue/ACM-9440/login-lock-the-account-after-five-failed-attempts
type: feature
kind: work_order
shape: single
parent: none
depends_on: none
score: 8
planner: planner-acm-9440
lead: lead-acm-9440
space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9
repo: /Users/dev/www/app-gama
worktree: /Users/dev/www/app-gama-acm-9440
pr: https://github.com/example-org/app-gama/pull/7440
status: pr_open
updated: 2026-12-01T12:00:00-0300
---

## Score

- clear-goal 2: the ticket names the limit and the lock time
- finish-line 2: every AC has a value and an owner
- bounded-impact 2: regression set named and run
- blast-radius 0: red · login and session
- no-product-decision 2: none

## Planned files

- api/src/auth/lock.ts

## Needs you

## Answered

## Files touched

- api/src/auth/lock.ts

## Log

- 2026-11-29T09:00:00-0300 planning: Planner started
- 2026-11-29T10:00:00-0300 waiting_approval: score 8 with a red blast radius
- 2026-11-29T11:00:00-0300 ready: APPROVED by Alex
- 2026-12-01T12:00:00-0300 pr_open: https://github.com/example-org/app-gama/pull/7440
