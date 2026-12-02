---
ticket: CTO-affinity-platform
title: CTO asks · affinity-platform
type: cto
space: sp9f8e7d6c5b4a39281706f5e4d3c2b1a0
repo: ~/www/affinity-platform
status: blocked
updated: 2026-12-02T09:00:00-0300
---

## Needs you

- 2026-12-02T09:00:00-0300 · a7 · access · grant the Lead read access to the carrier sandbox
  - Why: the Lead cannot reproduce sc-20002 without the sandbox.
  - Recommendation: grant read-only access for one week.
  - After your answer: I tell the Lead to reproduce the bug and send you the evidence.

## Answered

- 2026-12-01T17:00:00-0300 · a6 · permission · let the Lead run the carrier migration on staging · https://github.com/example-org/affinity-platform/pull/3602
  - Why: the migration rewrites the rate table and needs a staging run first.
  - Recommendation: allow it on staging only.
  - After your answer: I tell the Lead to run it and to post the row counts.
  - Answer: 2026-12-01T17:30:00-0300 · yes, staging only

## Log

- 2026-12-01T17:00:00-0300 needs_you a6: carrier migration on staging
- 2026-12-01T17:30:00-0300 answered a6: allowed on staging
- 2026-12-02T09:00:00-0300 needs_you a7: read access to the carrier sandbox
