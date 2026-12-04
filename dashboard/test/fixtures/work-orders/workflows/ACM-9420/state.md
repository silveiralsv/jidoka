---
ticket: ACM-9420
title: "Reports: export the agency report as CSV"
url: https://linear.app/example/issue/ACM-9420/reports-export-the-agency-report-as-csv
type: feature
kind: work_order
shape: single
parent: none
depends_on: none
score: 6
planner: planner-acm-9420
lead: none
space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9
repo: /Users/dev/www/app-gama
pr: none
status: waiting_approval
updated: 2026-12-01T16:00:00-0300
---

## Score

- clear-goal 2: the ticket says what the export must hold
- finish-line 2: every AC has a value and an owner
- bounded-impact 1: callers listed, not run
- blast-radius 1: yellow · a new route on the reports service
- no-product-decision 0: open decision on the old XLSX export

## Planned files

- services/reports/src/export/csv.ts

## Needs you

- 2026-12-01T16:00:00-0300 · a1 · decision · keep the old XLSX export next to the CSV, or drop it? · https://linear.app/example/issue/ACM-9420/reports-export-the-agency-report-as-csv
  - Why: two agencies still download the XLSX every week.
  - Recommendation: keep it for one more release.
  - After your answer: I finish the plan and set ready.

## Answered

## Log

- 2026-12-01T15:00:00-0300 planning: Planner started
- 2026-12-01T16:00:00-0300 waiting_approval: score 6, needs_you a1: keep the XLSX export?
