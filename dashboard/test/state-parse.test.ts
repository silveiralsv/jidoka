// JIDOKA-ENXUTO P13 · AC31 (RNF4): the state file parser, moved from herdr/mods/cto-board/parse.js into
// dashboard/lib/state-parse.ts with the same behavior. This file is the port of herdr/mods/cto-board/parse.check.mjs
// (the node self-check), assertion by assertion, for what the dashboard imports: parseTime, parseState and prUrl.
// The board-only helpers of parse.js (steps, ago, hhmm, mdPath, LIST_STATES, splitStates, noteUrl, REAL_NOTE) leave
// with the board mod. Ticket ids, spaces and URLs are the anonymized ones of the fixtures.
// TZ is fixed at -03:00 by vitest.config.ts, as parse.check.mjs fixed it, so local times are fixed.
import { describe, expect, it } from "vitest";
import * as parser from "../lib/state-parse";
import { SP_GAMA } from "./helpers";

type Line = { at: Date | null; text: string };
type Parsed = Record<string, unknown> & {
  ticket: string;
  status?: string;
  space?: string;
  title: string | null;
  url: string | null;
  source: string | null;
  pr: string | null;
  updatedAt: Date | null;
  log: Line[];
  last: Line | null;
  files: number;
};

// Typed views of the module: the tests read values, whatever types the module declares.
const parseState = (text: string, ticket?: string) => (parser.parseState as unknown as (t: string, k?: string) => Parsed)(text, ticket);
const parseTime = (s: string | null | undefined) => (parser.parseTime as unknown as (s: string | null | undefined) => Date | null)(s);
const prUrl = (text: string | null | undefined) => (parser.prUrl as unknown as (t: string | null | undefined) => string | null)(text);

describe("AC31: parseTime, the three time forms Leads write", () => {
  it("AC31: no offset is local time, -03 means -03:00, Z is UTC: all the same instant here", () => {
    for (const s of ["2026-11-10T13:00", "2026-11-10T13:00:00-03", "2026-11-10T13:00:00-03:00", "2026-11-10T16:00:00Z"])
      expect(parseTime(s)?.toISOString(), s).toBe("2026-11-10T16:00:00.000Z");
    expect(parseTime("2026-11-10T13:00:05-03")!.toISOString()).toBe("2026-11-10T16:00:05.000Z");
  });

  it("AC31: a word or nothing is not a time", () => {
    expect(parseTime("queued")).toBeNull();
    expect(parseTime(undefined)).toBeNull();
  });
});

describe("AC31: parseState, the frontmatter, the Log and the files touched", () => {
  it("AC31: an unknown status, '- none (investigation only)' and mixed Log times", () => {
    const s = parseState(`---
ticket: sc-21306
type: bug
space: ${SP_GAMA}
lead: lead-sc-21306
status: monitoring
updated: 2026-11-10T13:19:37-03:00
---

## Decisions

- Root cause: no code defect.

## Decisions (user)

- User chose: comment on ticket tagging the reporter.

## Files touched

- none (investigation only)

## Log

- 2026-11-10T12:57 queued
- 2026-11-10T13:03 investigation done (logs + staging DB); blocked on user decision: ~/claude-workflows/sc-21306/findings.md
- 2026-11-10T13:19:37-03:00 story moved to In Review; comment watcher armed (15 min poll, log: watch.log, output: new-comments.json)
`);
    expect(s.status).toBe("monitoring");
    expect(s.space).toBe(SP_GAMA);
    expect(s.updatedAt!.toISOString()).toBe("2026-11-10T16:19:37.000Z");
    expect(s.files).toBe(0);
    expect(s.log).toHaveLength(3);
    expect(s.log[0].at!.toISOString()).toBe("2026-11-10T15:57:00.000Z");
    expect(s.last!.text).toBe("story moved to In Review; comment watcher armed (15 min poll, log: watch.log, output: new-comments.json)");
  });

  it("AC31: '- none' is not a file; a Log time with a two-digit offset", () => {
    const s = parseState(`---
ticket: sc-21210
space: ${SP_GAMA}
status: blocked
updated: 2026-11-10T14:58:00-03:00
---

## Files touched

- none

## Log

- 2026-11-10T13:00:05-03 blocked: cloud CLI login expired, login started, waiting on browser
- 2026-11-10T13:06:36-03 investigation done; blocked: vendor sandbox sends no webhooks to staging (evidence in blocked.md)
- 2026-11-10T14:58:00-03:00 posted approved vendor comment (activity-21333, mention resolves to the reporter)
`);
    expect(s.files).toBe(0);
    expect(s.log[0].at!.toISOString()).toBe("2026-11-10T16:00:05.000Z");
  });

  it("AC31: five paths are five files; '- specs next to each' is not a file", () => {
    const s = parseState(`---
ticket: sc-21214
status: verifying
---

## Files touched

- api/src/orders/orders.service.ts
- api/src/orders/dto/orders-response.ts
- api/src/payments/payments.service.ts
- api/src/jobs/export-job.service.ts
- api/src/auth/session/session.supervisor.ts
- specs next to each

## Log

- 2026-11-10T14:23 plan ready: plan.md
`);
    expect(s.files).toBe(5);
    expect(s.status).toBe("verifying");
  });

  it("AC31: a file without frontmatter has no last Log line", () => {
    expect(parseState("no frontmatter at all").last).toBeNull();
  });
});

describe("AC31: prUrl and the PR of a state file", () => {
  it("AC31: the last PR URL of a text; none is null", () => {
    const pr = "2026-11-10T14:17:37-03:00 PR #42 open https://github.com/acme/app/pull/42 (commit 1a2b3c4d5); CI running";
    expect(prUrl(parseState(`## Log\n\n- ${pr}\n`).last!.text)).toBe("https://github.com/acme/app/pull/42");
    expect(prUrl("CI green, awaiting review")).toBeNull();
    expect(prUrl("closed https://github.com/o/r/pull/1, reopened as https://github.com/o/r/pull/2")).toBe("https://github.com/o/r/pull/2");
  });

  it("AC31: frontmatter `pr:` wins over the Log; `pr: none` or no field falls back to the last PR URL in the file", () => {
    const log = "## Log\n\n- 2026-11-10T14:17 PR open https://github.com/o/r/pull/7\n- 2026-11-10T14:30 CodeRabbit asked for a change\n";
    expect(parseState(`---\npr: https://github.com/o/r/pull/9\n---\n\n${log}`).pr).toBe("https://github.com/o/r/pull/9");
    expect(parseState(`---\npr: none\n---\n\n${log}`).pr).toBe("https://github.com/o/r/pull/7");
    expect(parseState(log).pr).toBe("https://github.com/o/r/pull/7");
    expect(parseState("---\npr: none\n---\n\n## Log\n\n- 2026-11-10T14:00 planning\n").pr).toBeNull();
  });
});

describe("AC31: the title and link of a ticket", () => {
  const story = "https://app.shortcut.com/acme/story/21306/staging-login-error";
  // A Linear ticket whose frontmatter `url:` is none: the link comes from the text.
  const lin = (text: string) => {
    const s = parseState(`---\nticket: ACM-482\nurl: none\n---\n${text}\n`);
    return [s.title, s.url, s.source];
  };

  it("AC31: without title or url fields, the Log's story URL gives both, titled from its slug, before its fragment", () => {
    const s = parseState(`---\nticket: sc-21306\n---\n\n## Log\n\n- 2026-11-10T13:10 see ${story}#activity-21326 (other: https://app.shortcut.com/acme/story/21300/other-story)\n`);
    expect([s.title, s.url, s.source]).toEqual(["Staging login error", story, "Shortcut"]);
  });

  it("AC31: the frontmatter wins and its quotes come off; the folder name is the ticket when the frontmatter has none", () => {
    const s = parseState(`---\ntitle: "Login: redirect loop"\nurl: https://linear.app/acme/issue/ACM-482\n---\n\n- ${story}\n`, "acm-482");
    expect([s.ticket, s.title, s.url, s.source]).toEqual(["acm-482", "Login: redirect loop", "https://linear.app/acme/issue/ACM-482", "Linear"]);
  });

  it("AC31: a Linear id in any case, with and without a slug; 'url: none' falls back to the text", () => {
    expect(lin("https://linear.app/acme/issue/acm-482/export-orders-as-csv?x=1")).toEqual([
      "Export orders as csv",
      "https://linear.app/acme/issue/acm-482/export-orders-as-csv",
      "Linear",
    ]);
    expect(lin("(https://linear.app/acme/issue/ACM-482).")).toEqual([null, "https://linear.app/acme/issue/ACM-482", "Linear"]);
  });

  it("AC31: another ticket's URL is never used; no URL gives no title and no link", () => {
    expect(lin("https://linear.app/acme/issue/ACM-483/other-thing and https://app.shortcut.com/a/story/4820/x")).toEqual([null, null, null]);
    expect(lin("no links")).toEqual([null, null, null]);
  });

  it("AC31: a Linear-style id never claims the Shortcut story with its digits", () => {
    expect(lin("https://app.shortcut.com/a/story/482/unrelated-story")).toEqual([null, null, null]);
  });

  it("AC31: another host: its name is the source", () => {
    const s = parseState(`---\nticket: x-1\ntitle: Fix the build\nurl: https://github.com/acme/app/issues/12\n---\n`);
    expect([s.title, s.source]).toEqual(["Fix the build", "github.com"]);
  });
});
