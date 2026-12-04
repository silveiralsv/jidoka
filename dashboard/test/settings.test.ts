// SETTINGS: the Settings tab. Per repository (one CTO per repo/space), what a Lead runs when it opens a pull request:
// a chosen skill, or the default (the Lead's own pr-watch loop).
// - lib/settings.ts `getSettings()`: `{ repos: [{ repo, cto: { address, live } | null, onPrOpen: { skill }, updated, by }],
//   skills: [{ name, description }] }`.
// - lib/settings.ts `saveRepoSetting({ repo, skill, headers })`: `{ ok: true, notified } | { error }`. Writes
//   `<workflows root>/settings.json` (temp file + rename), then `hc send <CTO of that repo> "Settings changed: ..."`.
// The module is loaded per test, so each test fails on its own until it exists.
//
// Fixtures (fixtures/settings, copied to a temp dir per test):
// - workflows/ACM-9601 (work order, repo /Users/dev/www/app-gama), workflows/ACM-9602 (v1, repo ~/code/app-beta).
// - workflows/settings.json: app-gama set to acme-pr-autopilot with an unknown key `note`; billing-service set (a repo
//   that no CTO and no state file names); an unknown top-level key `schema`.
// - skills/: acme-babysit-pr; acme-release-notes (no `name` in its frontmatter); notes/ (no SKILL.md); at runtime
//   acme-pr-autopilot -> fixtures/settings/skills-shared/acme-pr-autopilot (a symlinked dir) and acme-gone -> a path
//   that does not exist (a broken entry).
// - hc: fixtures/herdr. Live CTOs: app-gama (t13t, space SP_GAMA; t170 is a 2nd CTO there and loses), app-alfa (t148,
//   whose cwd is app-gama but whose `where` label says app-alfa).
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, missing, snapshot, type Run } from "./helpers";

const settings = () => import("../lib/settings");

const SRC = `${FIXTURES}settings/`;
const LOCAL = { host: "127.0.0.1:4400" };
const OWNER = { "tailscale-user-login": "dev@example.com", host: "dashboard-host.tail00000.ts.net" };

const SKILLS = [
  { name: "acme-babysit-pr", description: "Watch one open acme pull request until it merges, fixing CI and answering reviews." },
  { name: "acme-pr-autopilot", description: "Follow a PR to merge: CI, reviews, merge queue." },
  { name: "acme-release-notes", description: "Write the release notes of an acme release." },
];

// A recorded hc: `ls` and `get` from fixtures/herdr (minus the `drop` addresses); `send` resolves, or fails with
// `sendFails`. Every call is pushed to `calls` as [cmd, ...args].
function hc(calls: string[][], opts: { drop?: string[]; sendFails?: boolean } = {}): Run {
  const read = (p: string) => readFileSync(FIXTURES + p, "utf8");
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "ls") {
      const ls = JSON.parse(read("herdr/ls.json")) as { terminals: { address: string }[] };
      ls.terminals = ls.terminals.filter((t) => !opts.drop?.includes(t.address));
      return JSON.stringify(ls);
    }
    if (args[0] === "get") return read(`herdr/get-${args[1]}.json`);
    if (args[0] === "send") {
      if (opts.sendFails) throw Object.assign(new Error("hc: terminal is waiting for a permission"), { code: 1 });
      return "";
    }
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
}
const sends = (calls: string[][]) => calls.filter((c) => c[1] === "send");

type Saved = { schema?: number; repos: Record<string, { onPrOpen: { skill: string | null }; updated: string; by: string; note?: string }> };

const saved = { workflows: process.env.JIDOKA_WORKFLOWS, skills: process.env.JIDOKA_SKILLS_DIR, config: process.env.CLAUDE_CONFIG_DIR };
const restore = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

const tmp = mkdtempSync(join(tmpdir(), "settings-"));
let root: string; // the temp JIDOKA_WORKFLOWS
let skills: string; // the temp JIDOKA_SKILLS_DIR
let file: string; // <root>/settings.json
let calls: string[][];

beforeEach(() => {
  const dir = mkdtempSync(join(tmp, "case-"));
  root = join(dir, "workflows");
  skills = join(dir, "skills");
  file = join(root, "settings.json");
  cpSync(`${SRC}workflows`, root, { recursive: true });
  cpSync(`${SRC}skills`, skills, { recursive: true });
  symlinkSync(`${SRC}skills-shared/acme-pr-autopilot`, join(skills, "acme-pr-autopilot"));
  symlinkSync(join(dir, "nowhere"), join(skills, "acme-gone"));
  process.env.JIDOKA_WORKFLOWS = root;
  process.env.JIDOKA_SKILLS_DIR = skills;
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  calls = [];
  setHerdrRunner(hc(calls));
});

afterEach(() => {
  vi.unstubAllEnvs();
  setHerdrRunner(missing);
  restore("JIDOKA_WORKFLOWS", saved.workflows);
  restore("JIDOKA_SKILLS_DIR", saved.skills);
  restore("CLAUDE_CONFIG_DIR", saved.config);
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const readSaved = () => JSON.parse(readFileSync(file, "utf8")) as Saved;

describe("ST: getSettings", () => {
  it("ST1: skills are every <dir>/SKILL.md under JIDOKA_SKILLS_DIR, with name and description from the frontmatter, sorted by name", async () => {
    const { getSettings } = await settings();
    // acme-pr-autopilot is a symlinked dir (followed); acme-release-notes has no `name` (the dir name);
    // its quoted description loses the quotes; acme-gone (broken symlink) and notes/ (no SKILL.md) are skipped.
    expect((await getSettings()).skills).toEqual(SKILLS);
  });

  it("ST2: without JIDOKA_SKILLS_DIR, the skills root is ${CLAUDE_CONFIG_DIR}/skills", async () => {
    delete process.env.JIDOKA_SKILLS_DIR;
    const config = join(root, "..", "config");
    mkdirSync(join(config, "skills"), { recursive: true });
    cpSync(join(skills, "acme-babysit-pr"), join(config, "skills", "acme-babysit-pr"), { recursive: true });
    process.env.CLAUDE_CONFIG_DIR = config;
    const { getSettings } = await settings();
    expect((await getSettings()).skills).toEqual([SKILLS[0]]);
  });

  it("ST3: repos are the live CTOs' repos and the state files' repos, sorted, each with its CTO and its setting", async () => {
    const { getSettings } = await settings();
    const { repos } = await getSettings();
    expect(repos).toEqual([
      // A live CTO (its `where` label before " / "), no state file, no setting: the default.
      { repo: "app-alfa", cto: expect.objectContaining({ address: "t148", live: true }), onPrOpen: { skill: null }, updated: null, by: null },
      // A state file (`repo: ~/code/app-beta`, basename), no live CTO.
      { repo: "app-beta", cto: null, onPrOpen: { skill: null }, updated: null, by: null },
      // Both, and set in settings.json.
      {
        repo: "app-gama",
        cto: expect.objectContaining({ address: "t13t", live: true }),
        onPrOpen: { skill: "acme-pr-autopilot" },
        updated: "2026-11-30T13:00:00.000Z",
        by: "dev@example.com",
      },
    ]);
    // billing-service is only in settings.json: not a listed repo.
  });

  it("ST4: a missing settings.json means the default for every repo, and reading creates nothing", async () => {
    rmSync(file);
    const before = snapshot(root);
    const { getSettings } = await settings();
    const { repos } = await getSettings();
    expect(repos.map((r) => [r.repo, r.onPrOpen.skill, r.updated, r.by])).toEqual([
      ["app-alfa", null, null, null],
      ["app-beta", null, null, null],
      ["app-gama", null, null, null],
    ]);
    expect(snapshot(root)).toEqual(before);
  });

  it("ST5: without hc, the repos come from the state files only, with no CTO", async () => {
    setHerdrRunner(missing);
    const { getSettings } = await settings();
    const { repos } = await getSettings();
    expect(repos.map((r) => [r.repo, r.cto, r.onPrOpen.skill])).toEqual([
      ["app-beta", null, null],
      ["app-gama", null, "acme-pr-autopilot"],
    ]);
  });

  it("ST6: getSettings writes nothing and sends nothing", async () => {
    const before = snapshot(root);
    const { getSettings } = await settings();
    await getSettings();
    expect(snapshot(root)).toEqual(before);
    expect(sends(calls)).toEqual([]);
  });
});

describe("ST: saveRepoSetting refusals", () => {
  it("ST7: a sender who is not the owner is forbidden before any write or hc call", async () => {
    const before = snapshot(root);
    const { saveRepoSetting } = await settings();
    const other = { "tailscale-user-login": "someone@example.com", host: "127.0.0.1:4400" };
    expect(await saveRepoSetting({ repo: "app-gama", skill: "acme-babysit-pr", headers: other })).toEqual({ error: "forbidden" });
    expect(await saveRepoSetting({ repo: "app-gama", skill: null, headers: new Headers({ host: "dashboard-host.tail00000.ts.net" }) })).toEqual({
      error: "forbidden",
    });
    expect(calls).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it("ST8: a skill that is not in the skills list is unknown_skill, with no write and no send", async () => {
    const before = snapshot(root);
    const { saveRepoSetting } = await settings();
    for (const skill of ["acme-nope", "acme-gone", "notes", "/acme-babysit-pr", "", "../acme-babysit-pr"])
      expect(await saveRepoSetting({ repo: "app-gama", skill, headers: LOCAL })).toEqual({ error: "unknown_skill" });
    expect(sends(calls)).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it("ST9: a repo that is not in the repos list is not_found, with no write and no send", async () => {
    const before = snapshot(root);
    const { saveRepoSetting } = await settings();
    for (const repo of ["billing-service", "app-nowhere", "../app-gama", "", "app-gama-old"])
      expect(await saveRepoSetting({ repo, skill: "acme-babysit-pr", headers: LOCAL })).toEqual({ error: "not_found" });
    expect(sends(calls)).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });
});

describe("ST: saveRepoSetting writes and notifies", () => {
  it("ST10: saves the skill for a repo with a live CTO and tells that CTO, once, with no flags", async () => {
    const { saveRepoSetting } = await settings();
    const t0 = Math.floor(Date.now() / 1000) * 1000;
    expect(await saveRepoSetting({ repo: "app-alfa", skill: "acme-babysit-pr", headers: OWNER })).toEqual({ ok: true, notified: true });
    const t1 = Date.now();

    const { repos } = readSaved();
    expect(repos["app-alfa"]).toEqual({ onPrOpen: { skill: "acme-babysit-pr" }, updated: expect.any(String), by: "dev@example.com" });
    expect(repos["app-alfa"].updated).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(Date.parse(repos["app-alfa"].updated)).toBeGreaterThanOrEqual(t0);
    expect(Date.parse(repos["app-alfa"].updated)).toBeLessThanOrEqual(t1);

    expect(sends(calls)).toEqual([
      ["hc", "send", "t148", `Settings changed: app-alfa · on PR open: /acme-babysit-pr. Read ${join(root, "settings.json")}.`],
    ]);
  });

  it("ST11: null is the default pr-watch; a local request is by 'local'; the other repos and the unknown keys stay", async () => {
    const { saveRepoSetting } = await settings();
    expect(await saveRepoSetting({ repo: "app-gama", skill: null, headers: LOCAL })).toEqual({ ok: true, notified: true });

    const after = readSaved();
    expect(after.schema).toBe(1);
    expect(after.repos["app-gama"]).toEqual({ onPrOpen: { skill: null }, updated: expect.any(String), by: "local", note: "set by Alex" });
    expect(after.repos["billing-service"]).toEqual({
      onPrOpen: { skill: "acme-babysit-pr" },
      updated: "2026-11-29T12:00:00.000Z",
      by: "local",
    });
    // t13t is the app-gama CTO; t170 (a 2nd CTO in that space) is never told.
    expect(sends(calls)).toEqual([["hc", "send", "t13t", `Settings changed: app-gama · on PR open: default pr-watch. Read ${file}.`]]);
  });

  it("ST12: a repo without a live CTO is still saved, with notified false and no send", async () => {
    const { saveRepoSetting } = await settings();
    expect(await saveRepoSetting({ repo: "app-beta", skill: "acme-release-notes", headers: LOCAL })).toEqual({ ok: true, notified: false });
    expect(readSaved().repos["app-beta"]).toMatchObject({ onPrOpen: { skill: "acme-release-notes" }, by: "local" });
    expect(sends(calls)).toEqual([]);
  });

  it("ST13: a failing hc send keeps the saved setting (no rollback), with notified false", async () => {
    setHerdrRunner(hc(calls, { sendFails: true }));
    const { saveRepoSetting } = await settings();
    expect(await saveRepoSetting({ repo: "app-gama", skill: "acme-babysit-pr", headers: LOCAL })).toEqual({ ok: true, notified: false });
    expect(readSaved().repos["app-gama"]).toMatchObject({ onPrOpen: { skill: "acme-babysit-pr" }, by: "local", note: "set by Alex" });
    expect(sends(calls)).toHaveLength(1);
  });

  it("ST14: with no settings.json, the save creates it with that repo only", async () => {
    rmSync(file);
    const { saveRepoSetting } = await settings();
    expect(await saveRepoSetting({ repo: "app-beta", skill: "acme-pr-autopilot", headers: LOCAL })).toEqual({ ok: true, notified: false });
    expect(readSaved()).toEqual({ repos: { "app-beta": { onPrOpen: { skill: "acme-pr-autopilot" }, updated: expect.any(String), by: "local" } } });
  });

  it("ST15: the save changes only settings.json: no temp file stays, nothing else under the root or the skills dir changes", async () => {
    const before = snapshot(root);
    const skillsBefore = snapshot(skills);
    const { saveRepoSetting } = await settings();
    await saveRepoSetting({ repo: "app-gama", skill: "acme-babysit-pr", headers: LOCAL });
    const after = snapshot(root);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect({ ...after, "settings.json": "" }).toEqual({ ...before, "settings.json": "" });
    expect(after["settings.json"]).not.toEqual(before["settings.json"]);
    expect(readdirSync(root).sort()).toEqual(["ACM-9601", "ACM-9602", "settings.json"]);
    expect(snapshot(skills)).toEqual(skillsBefore);
  });

  it("ST16: the CTO address comes from hc on the server, never from the request", async () => {
    const { saveRepoSetting } = await settings();
    const input = { repo: "app-gama", skill: "acme-babysit-pr", headers: LOCAL, address: "t999", cto: { address: "t999" } };
    expect(await saveRepoSetting(input as Parameters<typeof saveRepoSetting>[0])).toEqual({ ok: true, notified: true });
    expect(sends(calls).map((c) => c[2])).toEqual(["t13t"]);
    for (const c of sends(calls)) expect(c).toHaveLength(4); // cmd, "send", address, message: never --force
  });

  it("ST17: getSettings reads back what the save wrote", async () => {
    const { getSettings, saveRepoSetting } = await settings();
    await saveRepoSetting({ repo: "app-beta", skill: "acme-babysit-pr", headers: OWNER });
    const beta = (await getSettings()).repos.find((r) => r.repo === "app-beta")!;
    expect(beta).toMatchObject({ onPrOpen: { skill: "acme-babysit-pr" }, by: "dev@example.com" });
    expect(Date.parse(beta.updated!)).not.toBeNaN();
  });
});
