// Self-check for parse.js: node herdr/mods/cto-board/parse.check.mjs
process.env.TZ = "Etc/GMT+3"; // fixed -03:00, no daylight time, so local times are fixed
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { parseTime, parseState, mdPath, prUrl, steps, ago, hhmm, LIST_STATES, splitStates, noteUrl, REAL_NOTE } from "./parse.js";

// The three time forms Leads write, all the same instant here.
for (const s of ["2026-11-10T13:00", "2026-11-10T13:00:00-03", "2026-11-10T13:00:00-03:00", "2026-11-10T16:00:00Z"])
  assert.equal(parseTime(s)?.toISOString(), "2026-11-10T16:00:00.000Z", s);
assert.equal(parseTime("2026-11-10T13:00:05-03").toISOString(), "2026-11-10T16:00:05.000Z");
assert.equal(parseTime("queued"), null);
assert.equal(parseTime(undefined), null);

// sc-1306: unknown status, "- none (investigation only)", mixed log times.
const s1306 = parseState(`---
ticket: sc-1306
type: bug
space: sp58635156da1b6b7888907ee0597952a3
lead: lead-sc-1306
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

- 2026-11-10T12:57 queued by the CTO
- 2026-11-10T13:03 investigation done (logs + staging DB); blocked on user decision: ~/claude-workflows/sc-1306/findings.md
- 2026-11-10T13:19:37-03:00 story moved to In Review; comment watcher armed (15 min poll, log: watch.log, output: new-comments.json)
`);
assert.equal(s1306.status, "monitoring");
assert.equal(s1306.space, "sp58635156da1b6b7888907ee0597952a3");
assert.equal(s1306.updatedAt.toISOString(), "2026-11-10T16:19:37.000Z");
assert.equal(s1306.files, 0);
assert.equal(s1306.log.length, 3);
assert.equal(s1306.log[0].at.toISOString(), "2026-11-10T15:57:00.000Z");
assert.equal(s1306.last.text, "story moved to In Review; comment watcher armed (15 min poll, log: watch.log, output: new-comments.json)");
assert.equal(mdPath(s1306.log[1].text, "/h/claude-workflows/sc-1306", "/h"), "/h/claude-workflows/sc-1306/findings.md");

// sc-1210: "- none", blocked, a bare md name in an older line, none in the last.
const s1210 = parseState(`---
ticket: sc-1210
space: sp58635156da1b6b7888907ee0597952a3
status: blocked
updated: 2026-11-10T14:58:00-03:00
---

## Files touched

- none

## Log

- 2026-11-10T13:00:05-03 blocked: cloud CLI login expired, login started, waiting on browser
- 2026-11-10T13:06:36-03 investigation done; blocked: vendor sandbox sends no webhooks to staging (evidence in blocked.md)
- 2026-11-10T14:58:00-03:00 posted approved vendor comment (activity-1333, mention resolves to the reporter)
`);
assert.equal(s1210.files, 0);
assert.equal(s1210.log[0].at.toISOString(), "2026-11-10T16:00:05.000Z");
assert.equal(mdPath(s1210.log[1].text, "/d", "/h"), "/d/blocked.md");
assert.equal(mdPath("sent BLOCKED vendor-portal-login.md; waiting for user login", "/d", "/h"), "/d/vendor-portal-login.md");
assert.equal(mdPath(s1210.last.text, "/d", "/h"), null);
assert.equal(mdPath("notes in README.mdx", "/d", "/h"), null);

// sc-1214: five paths plus "- specs next to each", verifying.
const s1214 = parseState(`---
ticket: sc-1214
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

- 2026-11-10T14:23 PLAN_READY: plan.md
`);
assert.equal(s1214.files, 5);
assert.equal(mdPath(s1214.last.text, "/d", "/h"), "/d/plan.md");

// sc-1309: done, a PR URL in the log.
const pr = "2026-11-10T14:17:37-03:00 PR #42 open https://github.com/acme/app/pull/42 (commit 1a2b3c4d5); CI running";
assert.equal(prUrl(parseState(`## Log\n\n- ${pr}\n`).last.text), "https://github.com/acme/app/pull/42");
assert.equal(prUrl("CI green, awaiting review"), null);
assert.equal(prUrl("closed https://github.com/o/r/pull/1, reopened as https://github.com/o/r/pull/2"), "https://github.com/o/r/pull/2");
// The card's PR: frontmatter `pr:` wins over the log; `pr: none` or no field falls back to the last PR URL in the file.
const log = "## Log\n\n- 2026-11-10T14:17 PR open https://github.com/o/r/pull/7\n- 2026-11-10T14:30 CodeRabbit asked for a change\n";
assert.equal(parseState(`---\npr: https://github.com/o/r/pull/9\n---\n\n${log}`).pr, "https://github.com/o/r/pull/9");
assert.equal(parseState(`---\npr: none\n---\n\n${log}`).pr, "https://github.com/o/r/pull/7");
assert.equal(parseState(log).pr, "https://github.com/o/r/pull/7");
assert.equal(parseState("---\npr: none\n---\n\n## Log\n\n- 2026-11-10T14:00 planning\n").pr, null);
assert.equal(parseState("no frontmatter at all").last, null);

// Title and link. sc-1306 has no title or url field: its log names the story with a slug and a fragment.
const story = "https://app.shortcut.com/acme/story/1306/staging-login-error";
const s1306link = parseState(`---\nticket: sc-1306\n---\n\n## Log\n\n- 2026-11-10T13:10 see ${story}#activity-1326 (other: https://app.shortcut.com/acme/story/1300/other-story)\n`);
assert.deepEqual([s1306link.title, s1306link.url, s1306link.source], ["Staging login error", story, "Shortcut"]);
// Frontmatter wins, quotes come off; the folder name is the ticket when the frontmatter has none.
const fm = parseState(`---\ntitle: "Login: redirect loop"\nurl: https://linear.app/acme/issue/ENG-482\n---\n\n- ${story}\n`, "eng-482");
assert.deepEqual([fm.ticket, fm.title, fm.url, fm.source], ["eng-482", "Login: redirect loop", "https://linear.app/acme/issue/ENG-482", "Linear"]);
// Linear, ticket id in any case; with and without a slug; "url: none" falls back to the text.
const lin = (text) => { const s = parseState(`---\nticket: ENG-482\nurl: none\n---\n${text}\n`); return [s.title, s.url, s.source]; };
assert.deepEqual(lin("https://linear.app/acme/issue/eng-482/export-orders-as-csv?x=1"), ["Export orders as csv", "https://linear.app/acme/issue/eng-482/export-orders-as-csv", "Linear"]);
assert.deepEqual(lin("(https://linear.app/acme/issue/ENG-482)."), [null, "https://linear.app/acme/issue/ENG-482", "Linear"]);
// Another ticket's URL is never used; no URL gives no title and no link.
assert.deepEqual(lin("https://linear.app/acme/issue/ENG-483/other-thing and https://app.shortcut.com/a/story/4820/x"), [null, null, null]);
assert.deepEqual(lin("no links"), [null, null, null]);
// A Linear-style id never claims the Shortcut story with its digits.
assert.deepEqual(lin("https://app.shortcut.com/a/story/482/unrelated-story"), [null, null, null]);
// Another host: its name is the source.
const gh = parseState(`---\nticket: x-1\ntitle: Fix the build\nurl: https://github.com/acme/app/issues/12\n---\n`);
assert.deepEqual([gh.title, gh.source], ["Fix the build", "github.com"]);

// Stage mapping.
const names = (status) => steps(status).map((x) => `${x.state}:${x.name}`).join(" ");
assert.equal(names("planning"), "current:Plano todo:Testes todo:Implementa todo:Verifica todo:PR todo:Fim");
assert.equal(names("plan_ready"), "current:Plano pronto todo:Testes todo:Implementa todo:Verifica todo:PR todo:Fim");
assert.equal(names("testing"), "done:✓ Plano current:Testes todo:Implementa todo:Verifica todo:PR todo:Fim");
assert.equal(names("implementing"), "done:✓ Plano done:✓ Testes current:Implementa todo:Verifica todo:PR todo:Fim");
assert.equal(names("verifying"), "done:✓ Plano done:✓ Testes done:✓ Implementa current:Verifica todo:PR todo:Fim");
assert.equal(names("publishing"), "done:✓ Plano done:✓ Testes done:✓ Implementa done:✓ Verifica current:PR todo:Fim");
assert.equal(names("pr_open"), "done:✓ Plano done:✓ Testes done:✓ Implementa done:✓ Verifica current:PR aberto todo:Fim");
assert.equal(names("monitoring"), "done:✓ Plano done:✓ Testes done:✓ Implementa done:✓ Verifica current:Monitorando todo:Fim");
assert.equal(names("designing"), "current:Design todo:Testes todo:Implementa todo:Verifica todo:PR todo:Fim");
assert.equal(names("design_ready"), "current:Design pronto todo:Testes todo:Implementa todo:Verifica todo:PR todo:Fim");
assert.equal(names("promoting"), "done:✓ Plano done:✓ Testes done:✓ Implementa done:✓ Verifica current:Promover design todo:Fim");
assert.equal(names("done"),"done:✓ Plano done:✓ Testes done:✓ Implementa done:✓ Verifica done:✓ PR current:Fim");
for (const s of ["blocked", "failed", "queued", undefined]) assert.ok(steps(s).every((x) => x.state === "off"), String(s));

// Another machine's state files: LIST_STATES run by sh, split back into home and files.
const tmp = execFileSync("mktemp", ["-d"]).toString().trim();
execFileSync("sh", ["-c", `mkdir -p "$1/claude-workflows/A-1" "$1/claude-workflows/B-2" "$1/claude-workflows/C-3"
  printf -- '---\\nspace: sp1\\nstatus: verifying\\n---\\n' > "$1/claude-workflows/A-1/state.md"
  printf -- '---\\nspace: sp2\\n---\\n' > "$1/claude-workflows/B-2/state.md"
  printf 'no frontmatter' > "$1/claude-workflows/C-3/state.md"`, "sh", tmp]);
const list = (home, space) => splitStates(execFileSync("sh", ["-c", LIST_STATES, "sh", space], { env: { ...process.env, HOME: home } }).toString());
const listed = list(tmp, "sp1");
assert.equal(listed.home, tmp);
assert.deepEqual(listed.states.map((x) => x.dir), [`${tmp}/claude-workflows/A-1`]);
assert.equal(parseState(listed.states[0].text, "A-1").status, "verifying");
assert.deepEqual(list(tmp, "sp2").states.map((x) => x.dir), [`${tmp}/claude-workflows/B-2`]);
execFileSync("rm", ["-rf", tmp]);
assert.deepEqual(list("/nowhere", "sp1"), { home: "/nowhere", states: [] });

// goal.md/plan.md as links into an Obsidian vault: only a link into a folder with .obsidian above it opens in Obsidian.
const v = execFileSync("mktemp", ["-d"]).toString().trim();
execFileSync("sh", ["-c", `mkdir -p "$1/vault/.obsidian" "$1/vault/acme/Tickets/X-1" "$1/wf" "$1/other"
  touch "$1/vault/acme/Tickets/X-1/plan.md" "$1/other/plan.md" "$1/wf/goal.md"
  ln -s "$1/vault/acme/Tickets/X-1/plan.md" "$1/wf/plan.md"; ln -s "$1/other/plan.md" "$1/wf/other.md"`, "sh", v]);
const real = (f) => execFileSync("sh", ["-c", REAL_NOTE, "sh", `${v}/wf/${f}`]).toString();
assert.equal(real("plan.md"), `${v}/vault/acme/Tickets/X-1/plan.md`);
assert.equal(real("goal.md"), ""); // plain file
assert.equal(real("other.md"), ""); // link outside a vault
assert.equal(noteUrl("/a b/plan.md"), "obsidian://open?path=%2Fa%20b%2Fplan.md");
assert.equal(noteUrl(""), null);
execFileSync("rm", ["-rf", v]);

// Relative time and clock.
const now = Date.parse("2026-11-10T17:00:00Z");
assert.equal(ago(new Date(now - 20000), now), "agora");
assert.equal(ago(new Date(now - 4 * 60000), now), "há 4 min");
assert.equal(ago(new Date(now - 3 * 3600000), now), "há 3 h");
assert.equal(ago(new Date(now - 50 * 3600000), now), "há 2 d");
assert.equal(ago(null, now), "");
assert.equal(hhmm(parseTime("2026-11-10T09:05:00-03:00")), "09:05");
assert.equal(hhmm(null), "");

console.log("parse.check: ok");
