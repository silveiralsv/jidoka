// JIDOKA-ENXUTO P1 · lib/accounts.ts: the accounts of this machine and the account of a repository.
// - `listAccounts(): Promise<Account[]>`, `Account = { name: string; configDir: string; default: boolean }`: one per
//   Claude home of paths.claudeHomes(), named after its dir without the leading dot (~/.claude is `claude`,
//   ~/.claude-acme is `claude-acme`), sorted by name. No configuration. `default` is true only for the home that is
//   exactly `<os.homedir()>/.claude`: Claude Code runs it without CLAUDE_CONFIG_DIR (its config is ~/.claude.json).
// - `accountOfRepo(repo: string): Promise<string | null>`: an explicit entry in settings.json
//   (`clients.<account>.repos[]`; `~/...` and the absolute path are the same repo), else the account whose transcripts
//   have the most sessions with a cwd inside the repo or inside a sibling worktree `<repo>-<something>`, else null.
// The module is loaded per test, so each test fails on its own until the module exists.
//
// Fixture homes (fixtures/enxuto/homes, one transcript file per session; HOME is /Users/dev):
// - claude:      app-alfa (1), app-alfa/web (1), app-beta (1 session with 3 answers)
// - claude-acme: app-alfabet (3, another repo), app-gama/api (1)
// - claude-beta: app-beta-acm-9710 (1), app-beta-acm-9711 (1), both sibling worktrees of app-beta
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES } from "./helpers";

const accounts = () => import("../lib/accounts");

const HOMES = `${FIXTURES}enxuto/homes`;
const tmp = mkdtempSync(join(tmpdir(), "enxuto-accounts-"));
let n = 0;
// A fresh workflows root, with settings.json when given.
function workflows(settings?: unknown) {
  const dir = join(tmp, `wf-${++n}`);
  mkdirSync(dir, { recursive: true });
  if (settings !== undefined) writeFileSync(join(dir, "settings.json"), JSON.stringify(settings, null, 2));
  return dir;
}

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOMES}/claude,${HOMES}/claude-acme,${HOMES}/claude-beta`);
  vi.stubEnv("JIDOKA_WORKFLOWS", workflows());
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("AC15: the accounts come from the machine", () => {
  it("AC15: three ~/.claude* dirs with projects/ and no configuration give three accounts", async () => {
    const home = join(tmp, "home");
    for (const d of [".claude-beta", ".claude", ".claude-acme"]) mkdirSync(join(home, d, "projects"), { recursive: true });
    mkdirSync(join(home, ".claude-old"), { recursive: true }); // no projects/: not an account
    writeFileSync(join(home, ".claude.json"), "{}"); // a file: not an account
    vi.stubEnv("HOME", home);
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", "");
    vi.stubEnv("JIDOKA_WORKFLOWS", join(tmp, "no-workflows-yet")); // no settings.json, no folder

    expect(await (await accounts()).listAccounts()).toEqual([
      { name: "claude", configDir: join(home, ".claude"), default: true },
      { name: "claude-acme", configDir: join(home, ".claude-acme"), default: false },
      { name: "claude-beta", configDir: join(home, ".claude-beta"), default: false },
    ]);
  });

  it("AC15: a ~/.claude* dir without projects/ is not an account", async () => {
    const home = join(tmp, "home-one");
    mkdirSync(join(home, ".claude", "projects"), { recursive: true });
    mkdirSync(join(home, ".claude-acme", "skills"), { recursive: true });
    vi.stubEnv("HOME", home);
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", "");

    expect(await (await accounts()).listAccounts()).toEqual([{ name: "claude", configDir: join(home, ".claude"), default: true }]);
  });

  it("AC15: the homes of JIDOKA_CLAUDE_HOMES, sorted by name; none is <home>/.claude, so none is the default, `claude` included", async () => {
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOMES}/claude-beta,${HOMES}/claude,${HOMES}/claude-acme`);
    expect(await (await accounts()).listAccounts()).toEqual([
      { name: "claude", configDir: `${HOMES}/claude`, default: false },
      { name: "claude-acme", configDir: `${HOMES}/claude-acme`, default: false },
      { name: "claude-beta", configDir: `${HOMES}/claude-beta`, default: false },
    ]);
  });

  it("AC5: a JIDOKA_CLAUDE_HOMES entry that is <home>/.claude (as `~/.claude` or absolute) is the default; the others are not", async () => {
    for (const own of ["~/.claude", "/Users/dev/.claude"]) {
      vi.stubEnv("JIDOKA_CLAUDE_HOMES", `/Users/dev/.claude-acme,${own},${HOMES}/claude-beta`);
      expect(await (await accounts()).listAccounts(), own).toEqual([
        { name: "claude", configDir: "/Users/dev/.claude", default: true },
        { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
        { name: "claude-beta", configDir: `${HOMES}/claude-beta`, default: false },
      ]);
    }
  });

  it("AC5: a home is the default only under the current os.homedir(): another HOME makes the same dir an ordinary account", async () => {
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", "/Users/dev/.claude,/Users/dev/.claude-acme");
    vi.stubEnv("HOME", "/Users/other");
    expect((await (await accounts()).listAccounts()).map((a) => [a.name, a.default])).toEqual([
      ["claude", false],
      ["claude-acme", false],
    ]);
  });
});

describe("RF9: the account of a repository, from the transcripts", () => {
  it("RF9: the account with the most sessions wins, not the most lines; sibling worktrees count", async () => {
    // claude: 1 session (3 answers) in app-beta; claude-beta: 2 sessions in app-beta-acm-9710 and app-beta-acm-9711.
    expect(await (await accounts()).accountOfRepo("/Users/dev/www/app-beta")).toBe("claude-beta");
  });

  it("RF9: a folder inside the repo counts; a repo whose name only starts the same does not", async () => {
    // claude: app-alfa and app-alfa/web (2); claude-acme: 3 sessions in app-alfabet, which is not app-alfa.
    const { accountOfRepo } = await accounts();
    expect(await accountOfRepo("/Users/dev/www/app-alfa")).toBe("claude");
    expect(await accountOfRepo("/Users/dev/www/app-gama")).toBe("claude-acme"); // app-gama/api only
  });

  it("RF9: ~/... and the absolute path are the same repo", async () => {
    expect(await (await accounts()).accountOfRepo("~/www/app-beta")).toBe("claude-beta");
  });

  it("RF9: a repo without sessions has no account", async () => {
    const { accountOfRepo } = await accounts();
    expect(await accountOfRepo("/Users/dev/www/mail-service")).toBeNull();
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(tmp, "no-such-home"));
    expect(await accountOfRepo("/Users/dev/www/app-beta")).toBeNull();
  });
});

describe("RF9: the account of a repository, from settings.json", () => {
  beforeEach(() => {
    vi.stubEnv(
      "JIDOKA_WORKFLOWS",
      workflows({
        clients: {
          "claude-acme": { repos: ["~/www/app-alfa"] },
          claude: { repos: ["/Users/dev/www/app-gama"], maxParallel: 2 },
        },
      }),
    );
  });

  it("RF9: an explicit entry wins over the transcripts", async () => {
    const { accountOfRepo } = await accounts();
    expect(await accountOfRepo("/Users/dev/www/app-alfa")).toBe("claude-acme"); // transcripts say claude
    expect(await accountOfRepo("/Users/dev/www/app-gama")).toBe("claude"); // transcripts say claude-acme
  });

  it("RF9: the entry matches in both forms, ~/... and absolute", async () => {
    const { accountOfRepo } = await accounts();
    expect(await accountOfRepo("~/www/app-alfa")).toBe("claude-acme");
    expect(await accountOfRepo("~/www/app-gama")).toBe("claude");
  });

  it("RF9: a repo without an entry still comes from the transcripts, else null", async () => {
    const { accountOfRepo } = await accounts();
    expect(await accountOfRepo("/Users/dev/www/app-beta")).toBe("claude-beta");
    expect(await accountOfRepo("/Users/dev/www/mail-service")).toBeNull();
  });
});
