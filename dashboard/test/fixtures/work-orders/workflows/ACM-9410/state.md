---
ticket: ACM-9410
title: "Email: move every route to MailRelay"
url: https://linear.app/example/project/email-move-every-route-to-mailrelay-0a1b2c3d4e5f
type: project
kind: work_order
shape: parent
parent: none
depends_on: none
score: 8
planner: planner-acm-9410
lead: none
space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9
repo: /Users/dev/www/app-gama
pr: none
status: running
updated: 2026-12-01T12:00:00-0300
---

## Score

- clear-goal 2: the project names every route and its new vendor
- finish-line 2: every AC has a value and an owner
- bounded-impact 1: callers listed, not run
- blast-radius 1: yellow · four routes of mail-service
- no-product-decision 2: none

## Planned files

- services/mail-service/src/routes/base.ts
- services/mail-service/src/routes/signup.ts
- services/mail-service/src/routes/invoice.ts

## Needs you

## Answered

- 2026-11-28T10:00:00-0300 · a1 · decision · split the project into four child tickets?
  - Why: the routes do not share code.
  - Recommendation: one child per route.
  - After your answer: I create the child tickets in Linear.
  - Answer: 2026-11-28T11:00:00-0300 · yes, one child per route

## Log

- 2026-11-28T09:00:00-0300 planning: Planner started
- 2026-11-28T10:00:00-0300 needs_you a1: split into four children
- 2026-11-28T11:00:00-0300 answered a1: one child per route
- 2026-11-28T12:00:00-0300 ready: score 8, auto-approved after the veto window
- 2026-11-28T13:00:00-0300 running: ACM-9411, ACM-9412 and ACM-9413 started
