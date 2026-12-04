---
ticket: ACM-9413
title: "Email: invoice route through MailRelay"
url: https://linear.app/example/issue/ACM-9413/email-invoice-route-through-mailrelay
type: feature
kind: work_order
shape: child
parent: ACM-9410
depends_on: none
score: none
planner: planner-acm-9410
lead: lead-acm-9413
space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9
repo: /Users/dev/www/mail-service
worktree: /Users/dev/www/mail-service-acm-9413
status: implementing
updated: 2026-12-01T15:30:00-0300
pr: none
---

## Planned files

- services/mail-service/src/routes/invoice.ts

## Needs you

- 2026-12-01T15:30:00-0300 · a3 · deviation · the invoice route also needs the reply-to header, outside the plan · https://github.com/example-org/mail-service/blob/main/src/routes/invoice.ts
  - Why: MailRelay drops the reply-to that SendHub set by default.
  - Recommendation: add the header in this ticket.
  - After your answer: I add it and update the finish line.

## Answered

- 2026-11-30T10:00:00-0300 · a2 · question · keep the SendHub fallback for one release?
  - Why: the invoice route has no retry yet.
  - Recommendation: no fallback.
  - After your answer: I remove the SendHub client.
  - Answer: 2026-11-30T10:20:00-0300 · no fallback

## Files touched

- services/mail-service/src/routes/invoice.ts

## Log

- 2026-11-28T13:10:00-0300 testing: Lead started
- 2026-11-30T10:00:00-0300 needs_you a2: keep the SendHub fallback?
- 2026-11-30T10:20:00-0300 answered a2: no fallback
- 2026-12-01T11:00:00-0300 implementing: tests accepted (5 new)
- 2026-12-01T15:30:00-0300 needs_you a3: reply-to header outside the plan
