// lib/state-write.ts (JIDOKA-ENXUTO P6): the scheduler's only write to a state.md. Sets frontmatter fields, refreshes
// `updated:`, appends one Log line, keeps every other byte, and writes through a temp file + rename. AC31: the board's
// parser (lib/state-parse.ts, the board's parse.js before P13) still reads the file. Works on copies in a temp folder only.
// vitest.config.ts fixes TZ at -03:00, so `now` 22:30Z is written 19:30:00-0300.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseState as parseJs } from "../lib/state-parse";
import { toState } from "../lib/sources/states";
import { updateState } from "../lib/state-write";
import { FIXTURES } from "./helpers";
import { realTmp } from "./runner-fixtures";

const NOW = new Date("2026-12-07T22:30:00Z");
const T = "2026-12-07T19:30:00-0300";

let dir: string;
let file: string;
beforeEach(() => {
  dir = join(realTmp("jidoka-state-write-"), "ACM-9801");
  mkdirSync(dir, { recursive: true });
  file = join(dir, "state.md");
});
afterEach(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

const read = () => readFileSync(file, "utf8");
type Parsed = Record<string, string> & { updatedAt: Date; last: { at: Date; text: string }; log: { at: Date | null; text: string }[] };
const parseState = (text: string, ticket: string) => parseJs(text, ticket) as unknown as Parsed;

const BASE = `---
ticket: ACM-9801
title: "Quotes: carrier line component"
kind: work_order
shape: child
parent: ACM-9800
lead: none
status: ready
updated: 2026-12-01T12:00:00-0300
---

## Planned files

- app/quotes/carrier-line.tsx

## Log

- 2026-12-01T12:00:00-0300 ready: plan approved
`;

describe("updateState", () => {
  it("replaces the value of an existing field, refreshes updated and appends the Log line; every other byte stays", async () => {
    writeFileSync(file, BASE);
    await updateState(file, { fields: { status: "running" }, log: "running: first child started" }, NOW);

    expect(read()).toBe(
      BASE.replace("status: ready", "status: running")
        .replace("updated: 2026-12-01T12:00:00-0300", `updated: ${T}`)
        .concat(`- ${T} running: first child started\n`),
    );
  });

  it("adds a missing field at the end of the frontmatter, in the order given", async () => {
    writeFileSync(file, BASE);
    await updateState(file, { fields: { lead: "lead-acm-9801", worktree: "/Users/dev/www/app-alfa-acm-9801", status: "running" } }, NOW);

    expect(read()).toBe(
      BASE.replace("lead: none", "lead: lead-acm-9801")
        .replace("status: ready", "status: running")
        .replace(`updated: 2026-12-01T12:00:00-0300\n---`, `updated: ${T}\nworktree: /Users/dev/www/app-alfa-acm-9801\n---`),
    );
  });

  it("adds updated when the file has none", async () => {
    writeFileSync(file, BASE.replace("updated: 2026-12-01T12:00:00-0300\n", ""));
    await updateState(file, { fields: { status: "running" } }, NOW);

    expect(read()).toBe(BASE.replace("status: ready", "status: running").replace("updated: 2026-12-01T12:00:00-0300\n", `updated: ${T}\n`));
  });

  it("with only a log, changes no field but updated", async () => {
    writeFileSync(file, BASE);
    await updateState(file, { log: "lead failed to start: hc is down" }, NOW);

    expect(read()).toBe(BASE.replace("updated: 2026-12-01T12:00:00-0300", `updated: ${T}`).concat(`- ${T} lead failed to start: hc is down\n`));
  });

  it("with only fields, appends no Log line", async () => {
    writeFileSync(file, BASE);
    await updateState(file, { fields: { status: "done" } }, NOW);
    expect(read().split("\n").filter((l) => l.startsWith("- 2026"))).toEqual(["- 2026-12-01T12:00:00-0300 ready: plan approved"]);
  });

  it("appends after the last Log line when another section follows the Log", async () => {
    const text = BASE.concat("\n## Files touched\n\n- app/quotes/carrier-line.tsx\n");
    writeFileSync(file, text);
    await updateState(file, { log: "lead started: lead-acm-9801" }, NOW);

    expect(read()).toBe(
      text
        .replace("updated: 2026-12-01T12:00:00-0300", `updated: ${T}`)
        .replace("ready: plan approved\n", `ready: plan approved\n- ${T} lead started: lead-acm-9801\n`),
    );
  });

  it("creates the Log section at the end when the file has none", async () => {
    const text = BASE.slice(0, BASE.indexOf("## Log"));
    writeFileSync(file, text);
    await updateState(file, { log: "running: first child started" }, NOW);

    const out = read();
    expect(out.startsWith(text.replace("updated: 2026-12-01T12:00:00-0300", `updated: ${T}`))).toBe(true);
    expect(out.endsWith(`## Log\n\n- ${T} running: first child started\n`)).toBe(true);
  });

  it("changes only the frontmatter: a body line that looks like a field stays", async () => {
    const text = BASE.replace("## Log", "## Decisions\n\nstatus: ready means the plan is approved\n\n## Log");
    writeFileSync(file, text);
    await updateState(file, { fields: { status: "running" } }, NOW);

    expect(read()).toContain("\nstatus: ready means the plan is approved\n");
    expect(read()).toContain("\nstatus: running\n");
  });

  it("writes through a temp file and a rename in the same folder: a new inode, and no temp file left", async () => {
    writeFileSync(file, BASE);
    const before = statSync(file).ino;
    await updateState(file, { fields: { status: "running" }, log: "x" }, NOW);

    expect(statSync(file).ino).not.toBe(before);
    expect(readdirSync(dir)).toEqual(["state.md"]);
  });

  it("rejects a field name that is not [a-z_]+, and writes nothing", async () => {
    writeFileSync(file, BASE);
    for (const key of ["Status", "bad-key", "a b", "", "x:y", "status\nlead"])
      await expect(updateState(file, { fields: { [key]: "running" }, log: "x" }, NOW)).rejects.toThrow();
    expect(read()).toBe(BASE);
    expect(readdirSync(dir)).toEqual(["state.md"]);
  });

  it("rejects a multi-line value or log, and writes nothing", async () => {
    writeFileSync(file, BASE);
    await expect(updateState(file, { fields: { status: "running\nlead: lead-x" } }, NOW)).rejects.toThrow();
    await expect(updateState(file, { fields: { status: "running\r" } }, NOW)).rejects.toThrow();
    await expect(updateState(file, { log: "one\n## Needs you" }, NOW)).rejects.toThrow();
    expect(read()).toBe(BASE);
    expect(readdirSync(dir)).toEqual(["state.md"]);
  });

  it("rejects when the file does not exist, and creates nothing", async () => {
    await expect(updateState(file, { fields: { status: "running" } }, NOW)).rejects.toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("AC31: the board's parser reads what updateState writes", () => {
  const copy = (ticket: string) => cpSync(join(FIXTURES, "enxuto", "workflows", ticket, "state.md"), file);

  it("AC31: a ready child after the Lead start: lead, worktree, status, updated and the last Log line", async () => {
    copy("ACM-9701");
    await updateState(
      file,
      { fields: { lead: "lead-acm-9701", worktree: "/Users/dev/www/app-alfa-acm-9701", status: "running" }, log: "lead started: lead-acm-9701" },
      NOW,
    );

    const s = parseState(read(), "ACM-9701");
    expect(s.ticket).toBe("ACM-9701");
    expect(s.title).toBe("Quotes: carrier line component");
    expect(s.lead).toBe("lead-acm-9701");
    expect(s.worktree).toBe("/Users/dev/www/app-alfa-acm-9701");
    expect(s.status).toBe("running");
    expect(s.updatedAt.toISOString()).toBe(NOW.toISOString());
    expect(s.last).toEqual({ at: NOW, text: "lead started: lead-acm-9701" });
    expect(s.pr).toBe("https://github.com/example-org/app-alfa/pull/9701");
  });

  it("AC31: a work order set done, in a file with empty sections before its Log", async () => {
    copy("ACM-9710");
    await updateState(file, { fields: { status: "done" }, log: "done: every child is done" }, NOW);

    const s = parseState(read(), "ACM-9710");
    expect(s.status).toBe("done");
    expect(s.log.at(-1)).toEqual({ at: NOW, text: "done: every child is done" });
    expect(s.log).toHaveLength(2);
    // and the dashboard's reader agrees
    const st = toState(read(), "ACM-9710");
    expect(st.status).toBe("done");
    expect(st.updatedAt).toEqual(NOW);
  });

  it("AC31: a file updated twice keeps both Log lines in order", async () => {
    copy("ACM-9701");
    await updateState(file, { fields: { status: "running" }, log: "lead started: lead-acm-9701" }, NOW);
    const later = new Date(NOW.getTime() + 60_000);
    await updateState(file, { fields: { status: "ready" }, log: "lead failed to start: hc run failed" }, later);

    const s = parseState(read(), "ACM-9701");
    expect(s.status).toBe("ready");
    expect(s.updatedAt).toEqual(later);
    expect(s.log.slice(-2).map((l) => l.text)).toEqual(["lead started: lead-acm-9701", "lead failed to start: hc run failed"]);
  });
});
