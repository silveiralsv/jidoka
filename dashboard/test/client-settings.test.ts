// JIDOKA-ENXUTO P7 · lib/client-settings.ts: the ONE reader of settings.json for the client model. Reads only.
// - `readClientSettings(): Promise<ClientSettings>`:
//   `client(account)` -> `{ repos: string[]; maxParallel: number; autoIntake: boolean }` from `clients.<account>`;
//     defaults `repos: []`, `maxParallel: 3`, `autoIntake: false`. `repos` is the list as written, strings only.
//   `repoClient`: Map, normalized repo path (`~` expanded, trailing slash dropped) -> account.
//   `onPrOpen(repo)`: a repo path or basename -> `repos.<basename>.onPrOpen.skill` when it is a string that matches
//     `^[a-z0-9][a-z0-9:_-]*$` (it goes into a prompt), else null.
//   A missing file, invalid JSON or a non-object gives all defaults and never throws.
// ACCOUNT-SKILL: the post-PR skill is one setting per account (client).
// - `client(account).onPrOpen: string | null`: `clients.<account>.onPrOpen.skill` under the same name rule; else null.
// - `postPrSkill(account, repo)`: the account's skill. Legacy fallback, read-only: only when `clients.<account>` has NO
//   `onPrOpen` key at all, the repo's `repos.<basename>.onPrOpen.skill`. An account with the key (`{ skill: null }`,
//   `{}`, or a skill name the rule refuses) never falls back.
// - `onPrOpen(repo)` keeps reading the legacy per-repo value only.
// - lib/accounts.ts and runner/main.ts read settings.json only through it: test/client-settings-reader.test.ts.
// HOME is /Users/dev.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readClientSettings, readSkills } from "../lib/client-settings";
import { FIXTURES } from "./helpers";

const tmp = mkdtempSync(join(tmpdir(), "enxuto-client-settings-"));
let n = 0;
let W: string;
// settings.json with `text` (a string as is, anything else as JSON); undefined leaves no file.
function settings(content?: unknown) {
  W = join(tmp, `wf-${++n}`);
  mkdirSync(W, { recursive: true });
  if (content !== undefined) writeFileSync(join(W, "settings.json"), typeof content === "string" ? content : JSON.stringify(content, null, 2));
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
}

// ACCOUNT-SKILL: a client also has `onPrOpen` (null by default).
const DEFAULTS = { repos: [], maxParallel: 3, autoIntake: false, onPrOpen: null };

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  settings();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("readClientSettings: a missing or broken file gives the defaults", () => {
  it("no settings.json: every client has the defaults, no repo has a client or a skill, and no file is made", async () => {
    const s = await readClientSettings();
    expect(s.client("claude-acme")).toEqual(DEFAULTS);
    expect(s.repoClient.size).toBe(0);
    expect(s.onPrOpen("/Users/dev/www/app-alfa")).toBeNull();
    expect(existsSync(join(W, "settings.json"))).toBe(false);
  });

  it("no workflows folder at all: the defaults, no throw", async () => {
    vi.stubEnv("JIDOKA_WORKFLOWS", join(tmp, "no-such-root"));
    const s = await readClientSettings();
    expect(s.client("claude-acme")).toEqual(DEFAULTS);
    expect(existsSync(join(tmp, "no-such-root"))).toBe(false);
  });

  for (const [name, text] of [
    ["not JSON", "{ clients: "],
    ["an empty file", ""],
    ["a JSON array", "[]"],
    ["JSON null", "null"],
    ["a JSON number", "42"],
    ["a JSON string", JSON.stringify("claude-acme")],
  ])
    it(`${name}: the defaults, never throws`, async () => {
      settings(text);
      const s = await readClientSettings();
      expect(s.client("claude-acme")).toEqual(DEFAULTS);
      expect(s.repoClient.size).toBe(0);
      expect(s.onPrOpen("app-alfa")).toBeNull();
    });

  it("reads only: a broken file is left as it is", async () => {
    settings("{ clients: ");
    await readClientSettings();
    expect(readFileSync(join(W, "settings.json"), "utf8")).toBe("{ clients: ");
  });
});

describe("readClientSettings: clients", () => {
  beforeEach(() =>
    settings({
      repos: { "app-alfa": { onPrOpen: { skill: "pr-babysit" }, updated: "2026-12-01T12:00:00.000Z", by: "local" } },
      clients: {
        "claude-acme": { repos: ["~/www/app-alfa", "/Users/dev/www/app-beta/"], maxParallel: 2, autoIntake: true },
        claude: { repos: ["/Users/dev/www/app-gama"] },
      },
    }),
  );

  it("a client's repos, maxParallel and autoIntake, as written", async () => {
    const s = await readClientSettings();
    expect(s.client("claude-acme")).toEqual({ repos: ["~/www/app-alfa", "/Users/dev/www/app-beta/"], maxParallel: 2, autoIntake: true, onPrOpen: null });
  });

  it("a client without maxParallel or autoIntake gets 3 and false", async () => {
    expect((await readClientSettings()).client("claude")).toEqual({ repos: ["/Users/dev/www/app-gama"], maxParallel: 3, autoIntake: false, onPrOpen: null });
  });

  it("a client that is not in the file gets the defaults", async () => {
    expect((await readClientSettings()).client("claude-beta")).toEqual(DEFAULTS);
  });

  it("names of Object.prototype are not clients", async () => {
    const s = await readClientSettings();
    for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) expect(s.client(name)).toEqual(DEFAULTS);
  });

  it("repoClient: each repo of each client, `~` expanded and the trailing slash dropped", async () => {
    const s = await readClientSettings();
    expect(s.repoClient).toBeInstanceOf(Map);
    expect(Object.fromEntries(s.repoClient)).toEqual({
      "/Users/dev/www/app-alfa": "claude-acme",
      "/Users/dev/www/app-beta": "claude-acme",
      "/Users/dev/www/app-gama": "claude",
    });
  });
});

describe("readClientSettings: values of the wrong type get the default", () => {
  it("a maxParallel that is not a positive integer is 3", async () => {
    const bad = [0, -1, 2.5, "4", null, true, [2], { n: 2 }];
    settings({ clients: Object.fromEntries(bad.map((v, i) => [`claude-${i}`, { maxParallel: v }])) });
    const s = await readClientSettings();
    bad.forEach((_, i) => expect(s.client(`claude-${i}`).maxParallel).toBe(3));
  });

  it("a positive integer maxParallel is kept, 1 too", async () => {
    settings({ clients: { claude: { maxParallel: 1 }, "claude-acme": { maxParallel: 7 } } });
    const s = await readClientSettings();
    expect(s.client("claude").maxParallel).toBe(1);
    expect(s.client("claude-acme").maxParallel).toBe(7);
  });

  it("an autoIntake that is not exactly true is false", async () => {
    const bad = ["true", 1, "yes", null, {}, [true]];
    settings({ clients: Object.fromEntries(bad.map((v, i) => [`claude-${i}`, { autoIntake: v }])) });
    const s = await readClientSettings();
    bad.forEach((_, i) => expect(s.client(`claude-${i}`).autoIntake).toBe(false));
  });

  it("repos that is not an array is []; entries that are not strings are dropped", async () => {
    settings({ clients: { claude: { repos: "~/www/app-alfa" }, "claude-acme": { repos: [42, "~/www/app-alfa", null, { p: "x" }] } } });
    const s = await readClientSettings();
    expect(s.client("claude").repos).toEqual([]);
    expect(s.client("claude-acme").repos).toEqual(["~/www/app-alfa"]);
    expect(Object.fromEntries(s.repoClient)).toEqual({ "/Users/dev/www/app-alfa": "claude-acme" });
  });

  it("clients that is not an object, or a client entry that is not one, gives the defaults", async () => {
    for (const clients of ["claude-acme", null, [{ repos: ["~/www/app-alfa"] }], 3]) {
      settings({ clients });
      const s = await readClientSettings();
      expect(s.client("claude-acme")).toEqual(DEFAULTS);
      expect(s.client("0")).toEqual(DEFAULTS);
      expect(s.repoClient.size).toBe(0);
    }
    settings({ clients: { "claude-acme": "~/www/app-alfa", claude: null } });
    const s = await readClientSettings();
    expect(s.client("claude-acme")).toEqual(DEFAULTS);
    expect(s.client("claude")).toEqual(DEFAULTS);
    expect(s.repoClient.size).toBe(0);
  });
});

describe("AC22: readClientSettings: the post-PR skill of a repo (`repos.<basename>.onPrOpen.skill`, as today)", () => {
  beforeEach(() =>
    settings({
      repos: {
        "app-alfa": { onPrOpen: { skill: "pr-babysit" }, updated: "2026-12-01T12:00:00.000Z", by: "dev@example.com" },
        "app-beta": { onPrOpen: { skill: null } },
        "app-gama": { onPrOpen: { skill: 42 } },
        "mail-service": { onPrOpen: { skill: "acme:pr-watch_2" } },
        "billing-service": { onPrOpen: {} },
      },
      clients: { "claude-acme": { repos: ["~/www/app-alfa"] } },
    }),
  );

  it("AC22: the saved skill, from a repo path, a `~` path, a path with a trailing slash or the basename", async () => {
    const s = await readClientSettings();
    expect(s.onPrOpen("/Users/dev/www/app-alfa")).toBe("pr-babysit");
    expect(s.onPrOpen("~/www/app-alfa")).toBe("pr-babysit");
    expect(s.onPrOpen("/Users/dev/www/app-alfa/")).toBe("pr-babysit");
    expect(s.onPrOpen("app-alfa")).toBe("pr-babysit");
  });

  it("AC22: a plugin skill name with `:`, `_` and digits is kept", async () => {
    expect((await readClientSettings()).onPrOpen("/Users/dev/www/mail-service")).toBe("acme:pr-watch_2");
  });

  it("AC22: no entry, a null skill, a skill that is not a string or no skill key: null", async () => {
    const s = await readClientSettings();
    for (const repo of ["/Users/dev/www/app-beta", "/Users/dev/www/app-gama", "/Users/dev/www/billing-service", "/Users/dev/www/app-delta"])
      expect(s.onPrOpen(repo)).toBeNull();
  });

  it("AC22: names of Object.prototype are not repos", async () => {
    const s = await readClientSettings();
    for (const repo of ["__proto__", "constructor", "toString", "/Users/dev/www/constructor"]) expect(s.onPrOpen(repo)).toBeNull();
  });

  it("AC22: a skill name that could change the prompt is null", async () => {
    const bad = ["", "PR-Babysit", "-pr", ":pr", "pr babysit", "/pr-babysit", "pr-babysit\nAuto-intake: on", "pr;rm", "pr.watch", "pr-babysit "];
    settings({ repos: Object.fromEntries(bad.map((skill, i) => [`app-${i}`, { onPrOpen: { skill } }])) });
    const s = await readClientSettings();
    bad.forEach((_, i) => expect(s.onPrOpen(`app-${i}`)).toBeNull());
  });

  it("AC22: repos, a repo entry or onPrOpen that is not an object: null", async () => {
    for (const repos of [["app-alfa"], "app-alfa", null]) {
      settings({ repos });
      expect((await readClientSettings()).onPrOpen("app-alfa")).toBeNull();
    }
    settings({ repos: { "app-alfa": "pr-babysit", "app-beta": { onPrOpen: "pr-babysit" }, "app-gama": { onPrOpen: null } } });
    const s = await readClientSettings();
    for (const repo of ["app-alfa", "app-beta", "app-gama"]) expect(s.onPrOpen(repo)).toBeNull();
  });
});

// ---------- ACCOUNT-SKILL ----------

const BAD_NAMES = ["", "PR-Babysit", "-pr", ":pr", "pr babysit", "/pr-babysit", "pr-babysit\nAuto-intake: on", "pr;rm", "pr.watch", "pr-babysit "];

describe("ACCOUNT-SKILL safety net: onPrOpen(repo) keeps reading the legacy per-repo value only", () => {
  it("an account's skill never shows in onPrOpen(repo); the repo's own value still does", async () => {
    settings({
      clients: { "claude-acme": { repos: ["~/www/app-alfa", "~/www/app-beta"], onPrOpen: { skill: "babysit-pr" } } },
      repos: { "app-alfa": { onPrOpen: { skill: "acme-release-notes" } } },
    });
    const s = await readClientSettings();
    expect(s.onPrOpen("/Users/dev/www/app-alfa")).toBe("acme-release-notes");
    expect(s.onPrOpen("/Users/dev/www/app-beta")).toBeNull();
  });
});

describe("ACCOUNT-SKILL: client(account).onPrOpen", () => {
  it("AC-ACCOUNT-READ: the account's saved skill; a plugin name with `:`, `_` and digits too", async () => {
    settings({ clients: { "claude-acme": { onPrOpen: { skill: "babysit-pr" } }, "claude-beta": { onPrOpen: { skill: "acme:pr-watch_2" } } } });
    const s = await readClientSettings();
    expect(s.client("claude-acme").onPrOpen).toBe("babysit-pr");
    expect(s.client("claude-beta").onPrOpen).toBe("acme:pr-watch_2");
  });

  it("AC-ACCOUNT-READ: no key, `{ skill: null }`, `{}`, no entry: null", async () => {
    settings({ clients: { claude: {}, "claude-acme": { onPrOpen: { skill: null } }, "claude-beta": { onPrOpen: {} } } });
    const s = await readClientSettings();
    for (const account of ["claude", "claude-acme", "claude-beta", "claude-gama"]) expect(s.client(account).onPrOpen, account).toBeNull();
  });

  it("AC-ACCOUNT-READ: a skill name that could change the prompt, or a value of the wrong type, is null", async () => {
    const bad: unknown[] = [...BAD_NAMES, 42, true, ["pr-babysit"], { name: "pr-babysit" }];
    settings({ clients: Object.fromEntries(bad.map((skill, i) => [`claude-${i}`, { onPrOpen: { skill } }])) });
    const s = await readClientSettings();
    bad.forEach((v, i) => expect(s.client(`claude-${i}`).onPrOpen, JSON.stringify(v)).toBeNull());
  });

  it("AC-ACCOUNT-READ: onPrOpen that is not an object is null", async () => {
    settings({ clients: { claude: { onPrOpen: "pr-babysit" }, "claude-acme": { onPrOpen: ["pr-babysit"] }, "claude-beta": { onPrOpen: null } } });
    const s = await readClientSettings();
    for (const account of ["claude", "claude-acme", "claude-beta"]) expect(s.client(account).onPrOpen, account).toBeNull();
  });
});

describe("ACCOUNT-SKILL: postPrSkill(account, repo), the rule a Lead gets", () => {
  // claude-acme has a skill; claude-beta has no key (legacy fallback); claude has an explicit none.
  beforeEach(() =>
    settings({
      clients: {
        "claude-acme": { repos: ["~/www/app-alfa"], onPrOpen: { skill: "babysit-pr" } },
        "claude-beta": { repos: ["~/www/app-beta"], maxParallel: 2 },
        claude: { repos: ["~/www/app-gama"], onPrOpen: { skill: null } },
        "claude-empty": { onPrOpen: {} },
        "claude-bad": { onPrOpen: { skill: "Babysit PR" } },
      },
      repos: {
        "app-alfa": { onPrOpen: { skill: "acme-release-notes" } },
        "app-beta": { onPrOpen: { skill: "pr-babysit" } },
        "app-gama": { onPrOpen: { skill: "pr-babysit" } },
        "app-delta": { onPrOpen: { skill: "pr babysit" } },
      },
    }),
  );

  it("AC-POSTPR-ACCOUNT: an account with a skill gives it, over the repo's legacy value", async () => {
    const s = await readClientSettings();
    expect(s.postPrSkill("claude-acme", "/Users/dev/www/app-alfa")).toBe("babysit-pr");
    expect(s.postPrSkill("claude-acme", "/Users/dev/www/app-beta")).toBe("babysit-pr");
  });

  it("AC-POSTPR-LEGACY: an account with NO onPrOpen key falls back to the repo's legacy value, from any spelling of the path", async () => {
    const s = await readClientSettings();
    for (const repo of ["/Users/dev/www/app-beta", "~/www/app-beta", "/Users/dev/www/app-beta/", "app-beta"]) expect(s.postPrSkill("claude-beta", repo), repo).toBe("pr-babysit");
    // an account that is not in the file has no key either
    expect(s.postPrSkill("claude-gama", "/Users/dev/www/app-gama")).toBe("pr-babysit");
  });

  it("AC-POSTPR-LEGACY: no fallback value: a repo without one, or with a name the rule refuses, gives null", async () => {
    const s = await readClientSettings();
    expect(s.postPrSkill("claude-beta", "/Users/dev/www/app-epsilon")).toBeNull();
    expect(s.postPrSkill("claude-beta", "/Users/dev/www/app-delta")).toBeNull();
  });

  it("AC-POSTPR-NONE: an account with `{ skill: null }` never falls back", async () => {
    const s = await readClientSettings();
    expect(s.postPrSkill("claude", "/Users/dev/www/app-gama")).toBeNull();
    expect(s.postPrSkill("claude", "/Users/dev/www/app-alfa")).toBeNull();
  });

  it("AC-POSTPR-NONE: an account with the key but no valid skill (`{}`, or a refused name) never falls back", async () => {
    const s = await readClientSettings();
    expect(s.client("claude-bad").onPrOpen).toBeNull();
    for (const account of ["claude-empty", "claude-bad"]) expect(s.postPrSkill(account, "/Users/dev/www/app-gama"), account).toBeNull();
  });

  it("AC-POSTPR-ACCOUNT: an invalid account skill name is ignored, for every name the rule refuses", async () => {
    settings({ clients: Object.fromEntries(BAD_NAMES.map((skill, i) => [`claude-${i}`, { onPrOpen: { skill } }])), repos: { "app-gama": { onPrOpen: { skill: "pr-babysit" } } } });
    const s = await readClientSettings();
    BAD_NAMES.forEach((v, i) => expect(s.postPrSkill(`claude-${i}`, "/Users/dev/www/app-gama"), JSON.stringify(v)).toBeNull());
  });

  it("names of Object.prototype are neither accounts nor repos", async () => {
    const s = await readClientSettings();
    for (const name of ["__proto__", "constructor", "toString"]) {
      expect(s.postPrSkill(name, `/Users/dev/www/${name}`), name).toBeNull();
      expect(s.client(name).onPrOpen, name).toBeNull();
    }
  });

  it("a missing or broken file: null, never throws, and the file is left as it is", async () => {
    for (const text of [undefined, "{ clients: ", "[]", "null"]) {
      settings(text);
      const s = await readClientSettings();
      expect(s.postPrSkill("claude-acme", "/Users/dev/www/app-alfa"), String(text)).toBeNull();
      expect(s.client("claude-acme").onPrOpen).toBeNull();
      if (text !== undefined) expect(readFileSync(join(W, "settings.json"), "utf8")).toBe(text);
    }
  });
});

// Ported in P13 from settings.test.ts (ST1, ST2: getSettings of lib/settings.ts, removed): the skill listing now lives
// in lib/client-settings.ts readSkills(). Fixtures: fixtures/settings/skills and skills-shared.
describe("readSkills: the installed skills (ported from settings.test.ts ST1, ST2)", () => {
  const SRC = `${FIXTURES}settings/`;
  const SKILLS = [
    { name: "acme-babysit-pr", description: "Watch one open acme pull request until it merges, fixing CI and answering reviews." },
    { name: "acme-pr-autopilot", description: "Follow a PR to merge: CI, reviews, merge queue." },
    { name: "acme-release-notes", description: "Write the release notes of an acme release." },
  ];
  let skills: string;
  beforeEach(() => {
    const dir = mkdtempSync(join(tmp, "skills-"));
    skills = join(dir, "skills");
    cpSync(`${SRC}skills`, skills, { recursive: true });
    symlinkSync(`${SRC}skills-shared/acme-pr-autopilot`, join(skills, "acme-pr-autopilot"));
    symlinkSync(join(dir, "nowhere"), join(skills, "acme-gone"));
    vi.stubEnv("JIDOKA_SKILLS_DIR", skills);
  });

  it("ST1: every <dir>/SKILL.md under JIDOKA_SKILLS_DIR, with name and description from the frontmatter, sorted by name", async () => {
    // acme-pr-autopilot is a symlinked dir (followed) whose quoted description loses the quotes; acme-release-notes
    // has no `name` (the dir name); acme-gone (broken symlink) and notes/ (no SKILL.md) are skipped.
    expect(await readSkills()).toEqual(SKILLS);
  });

  it("ST2: without JIDOKA_SKILLS_DIR, the skills root is ${CLAUDE_CONFIG_DIR}/skills", async () => {
    const config = join(skills, "..", "config");
    mkdirSync(join(config, "skills"), { recursive: true });
    cpSync(join(skills, "acme-babysit-pr"), join(config, "skills", "acme-babysit-pr"), { recursive: true });
    vi.stubEnv("JIDOKA_SKILLS_DIR", "");
    vi.stubEnv("CLAUDE_CONFIG_DIR", config);
    expect(await readSkills()).toEqual([SKILLS[0]]);
  });
});
