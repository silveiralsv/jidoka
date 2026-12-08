// JIDOKA-ENXUTO P5 review round, defect 1 · the account of a repo WITHOUT opening any transcript. Claude Code keeps a
// session at <home>/projects/<slug>/<session>.jsonl, <slug> = the launch cwd with every character that is not a
// letter, digit or "-" turned into "-". One slug rule in the code: `projectSlug(cwd)` of lib/sources/transcript.ts
// (findTranscript uses it too).
// Sessions of a repo for an account = the top-level *.jsonl files of the folders of <home>/projects named exactly
// slug(repo) or starting with slug(repo) + "-" (a folder inside the repo, a sibling worktree <repo>-<x>). Files under
// <session>/subagents/ are not sessions. The rest stays: a settings entry wins; most sessions wins; a tie goes to the
// first account by name; none -> null.
// The transcripts written here are not JSON, and the first of each folder has mode 000: an answer that needs their
// content cannot be right. readUsage and the file reads are spied.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readUsage } from "../lib/sources/usage";
import { FIXTURES } from "./helpers";

vi.mock("../lib/sources/usage", async (orig) => {
  const m = await orig<typeof import("../lib/sources/usage")>();
  return { ...m, readUsage: vi.fn(m.readUsage) };
});
vi.mock("node:fs", async (orig) => {
  const m = await orig<typeof import("node:fs")>();
  const spied = { ...m, createReadStream: vi.fn(m.createReadStream), readFileSync: vi.fn(m.readFileSync), openSync: vi.fn(m.openSync) };
  return { ...spied, default: spied };
});
vi.mock("node:fs/promises", async (orig) => {
  const m = await orig<typeof import("node:fs/promises")>();
  const spied = { ...m, readFile: vi.fn(m.readFile), open: vi.fn(m.open) };
  return { ...spied, default: spied };
});

const accounts = () => import("../lib/accounts");
const tmp = mkdtempSync(join(tmpdir(), "enxuto-accounts-folders-"));
let n = 0;

// Claude homes under a fresh dir: { "claude-acme": { "<cwd>": sessions } }. Each session file is not JSON; the first
// of each folder has mode 000. `subagents`: extra files under <first session>/subagents/.
function homes(spec: Record<string, Record<string, number>>, subagents = 0) {
  const base = join(tmp, `h-${++n}`);
  const dirs: string[] = [];
  for (const [account, cwds] of Object.entries(spec)) {
    const home = join(base, `.${account}`);
    dirs.push(home);
    mkdirSync(join(home, "projects"), { recursive: true });
    for (const [cwd, count] of Object.entries(cwds)) {
      const dir = join(home, "projects", cwd.replace(/[^A-Za-z0-9-]/g, "-"));
      mkdirSync(dir, { recursive: true });
      for (let i = 0; i < count; i++) {
        const id = `a0000000-0000-4000-8000-${String(n * 1000 + i).padStart(12, "0")}`;
        const file = join(dir, `${id}.jsonl`);
        writeFileSync(file, "not json, never read\n");
        if (i === 0) {
          const sub = join(dir, id, "subagents");
          mkdirSync(sub, { recursive: true });
          for (let k = 0; k < subagents; k++) writeFileSync(join(sub, `agent-${k}.jsonl`), "not json\n");
          chmodSync(file, 0o000);
        }
      }
      writeFileSync(join(dir, "notes.txt"), "not a session\n");
    }
  }
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", dirs.join(","));
}

// Every path given to a file read; none may be a transcript.
const reads = () =>
  [fs.createReadStream, fs.readFileSync, fs.openSync, fsp.readFile, fsp.open].flatMap((f) => (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0])));
const transcriptReads = () => reads().filter((p) => p.endsWith(".jsonl"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("HOME", "/Users/dev");
  const wf = join(tmp, `wf-${++n}`);
  mkdirSync(wf, { recursive: true });
  vi.stubEnv("JIDOKA_WORKFLOWS", wf);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => {
  for (const f of readdirSync(tmp, { recursive: true }) as string[]) if (f.endsWith(".jsonl")) chmodSync(join(tmp, f), 0o644);
  rmSync(tmp, { recursive: true, force: true });
});

describe("AC3: the account of a repo from the project folder names, no transcript read", () => {
  it("AC3: repoAccounts() never calls readUsage and never reads a transcript, and still answers", async () => {
    homes({ claude: { "/Users/dev/www/app-alfa": 1 }, "claude-acme": { "/Users/dev/www/app-alfa": 2 } });
    const clientOf = await (await accounts()).repoAccounts();
    expect(clientOf("/Users/dev/www/app-alfa")).toBe("claude-acme");
    expect(readUsage).not.toHaveBeenCalled();
    expect(transcriptReads()).toEqual([]);
  });

  it("AC3: listWorkOrders() never calls readUsage and never reads a transcript; the work order has its client", async () => {
    homes({ claude: { "/Users/dev/www/app-gama/api": 1 }, "claude-beta": { "/Users/dev/www/app-gama-acm-9790": 2 } });
    const wf = join(tmp, `wf-${++n}`);
    mkdirSync(join(wf, "ACM-9790"), { recursive: true });
    writeFileSync(
      join(wf, "ACM-9790", "state.md"),
      "---\nticket: ACM-9790\ntitle: \"Catalog: route filters\"\nkind: work_order\nshape: single\nparent: none\nrepo: /Users/dev/www/app-gama\nstatus: ready\n---\n",
    );
    vi.stubEnv("JIDOKA_WORKFLOWS", wf);
    const l = await (await import("../lib/work-orders")).listWorkOrders();
    expect(l.map((w) => [w.id, w.client])).toEqual([["ACM-9790", "claude-beta"]]);
    expect(readUsage).not.toHaveBeenCalled();
    expect(transcriptReads()).toEqual([]);
  });
});

describe("AC3: the folder-name rule", () => {
  it("AC3: the exact slug, a folder inside the repo and a sibling worktree count; a repo that only shares a prefix does not", async () => {
    homes({
      claude: { "/Users/dev/www/app-alfa": 1, "/Users/dev/www/app-alfa/web": 1, "/Users/dev/www/app-alfa-acm-9701": 1 },
      "claude-acme": { "/Users/dev/www/app-alfabet": 5 },
    });
    const clientOf = await (await accounts()).repoAccounts();
    expect(clientOf("/Users/dev/www/app-alfa")).toBe("claude"); // 3 sessions; app-alfabet's 5 are another repo
    expect(clientOf("/Users/dev/www/app-alfabet")).toBe("claude-acme");
    expect(clientOf("/Users/dev/www/app-alfa/web")).toBe("claude");
  });

  it("AC3: a cwd with dots, underscores and spaces", async () => {
    homes({
      claude: { "/Users/dev/www/acme_tools v2.1": 1 },
      "claude-beta": { "/Users/dev/www/acme_tools v2.1-acm-9702": 1, "/Users/dev/www/acme_tools v2.1/api": 1 },
    });
    const clientOf = await (await accounts()).repoAccounts();
    expect(clientOf("/Users/dev/www/acme_tools v2.1")).toBe("claude-beta");
    expect(clientOf("~/www/acme_tools v2.1")).toBe("claude-beta");
  });

  it("AC3: files under <session>/subagents/ are not sessions, nor other files of the folder", async () => {
    homes({ claude: { "/Users/dev/www/app-beta": 1 }, "claude-acme": { "/Users/dev/www/app-beta": 2 } }, 6);
    expect((await (await accounts()).repoAccounts())("/Users/dev/www/app-beta")).toBe("claude-acme");
  });

  it("AC3: a tie goes to the first account by name; no folder gives null; a settings entry wins", async () => {
    homes({ "claude-beta": { "/Users/dev/www/app-gama": 2 }, "claude-acme": { "/Users/dev/www/app-gama-acm-9703": 2 } });
    let clientOf = await (await accounts()).repoAccounts();
    expect(clientOf("/Users/dev/www/app-gama")).toBe("claude-acme");
    expect(clientOf("/Users/dev/www/mail-service")).toBeNull();
    expect(clientOf(null)).toBeNull();
    const wf = join(tmp, `wf-${++n}`);
    mkdirSync(wf, { recursive: true });
    writeFileSync(join(wf, "settings.json"), JSON.stringify({ clients: { claude: { repos: ["~/www/app-gama"] } } }));
    vi.stubEnv("JIDOKA_WORKFLOWS", wf);
    clientOf = await (await accounts()).repoAccounts();
    expect(clientOf("/Users/dev/www/app-gama")).toBe("claude");
  });
});

describe("one slug rule", () => {
  it("projectSlug(cwd) of lib/sources/transcript.ts: every character that is not a letter, digit or - becomes -", async () => {
    const { projectSlug } = (await import("../lib/sources/transcript")) as unknown as { projectSlug: (cwd: string) => string };
    expect(projectSlug("/Users/dev/www/app-alfa")).toBe("-Users-dev-www-app-alfa");
    expect(projectSlug("/Users/dev/www/acme_tools v2.1/api")).toBe("-Users-dev-www-acme-tools-v2-1-api");
  });

  it("the slug pattern is written once in lib/ and runner/", () => {
    const root = new URL("../", import.meta.url).pathname;
    const files = ["lib", "runner"].flatMap((d) => (readdirSync(join(root, d), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => join(root, d, f)));
    const hits = files.filter((f) => readFileSync(f, "utf8").includes("[^A-Za-z0-9-]"));
    expect(hits.map((f) => f.slice(root.length))).toEqual(["lib/sources/transcript.ts"]);
  });

  it("guard: every fixture project folder is the slug of the cwd its transcripts carry", () => {
    for (const home of ["enxuto/homes/claude", "enxuto/homes/claude-acme", "enxuto/homes/claude-beta", "claude-home-a", "claude-home-b"]) {
      const projects = join(FIXTURES, home, "projects");
      for (const rel of readdirSync(projects, { recursive: true }) as string[]) {
        if (!rel.endsWith(".jsonl")) continue;
        const folder = rel.split("/")[0];
        for (const line of readFileSync(join(projects, rel), "utf8").split("\n")) {
          const cwd = /"cwd":"([^"]+)"/.exec(line)?.[1];
          if (cwd) expect(cwd.replace(/[^A-Za-z0-9-]/g, "-"), `${home}/${rel}`).toBe(folder);
        }
      }
    }
  });
});
