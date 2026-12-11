// The repo an assigned ticket is planned in when nobody picks one: the account's first saved repo, else its only known
// repo; null when it has none, or several and none saved.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { intakeRepo } from "../lib/client-settings";
import { projectSlug } from "../lib/sources/transcript";

const tmp = mkdtempSync(join(tmpdir(), "intake-repo-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const W = join(tmp, "workflows");
const HOME = join(tmp, ".claude-acme");
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";

// A work order of `repo`, and a session of the account in that repo so the repo belongs to it.
function state(ticket: string, repo: string) {
  mkdirSync(join(W, ticket), { recursive: true });
  writeFileSync(join(W, ticket, "state.md"), `---\nticket: ${ticket}\nkind: work_order\nshape: single\nrepo: ${repo}\nstatus: done\n---\n`);
  const project = join(HOME, "projects", projectSlug(repo));
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "s.jsonl"), "");
}

beforeEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(W, { recursive: true });
  mkdirSync(join(HOME, "projects"), { recursive: true });
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", HOME);
});

it("no saved repo, one known repo: that repo", async () => {
  state("ACM-1", ALFA);
  expect(await intakeRepo("claude-acme")).toBe(ALFA);
});

it("no saved repo, two known repos: null (the user saves one)", async () => {
  state("ACM-1", ALFA);
  state("ACM-2", BETA);
  expect(await intakeRepo("claude-acme")).toBeNull();
});

it("a saved repo wins over the known ones", async () => {
  state("ACM-1", ALFA);
  state("ACM-2", BETA);
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients: { "claude-acme": { repos: [BETA] } } }));
  expect(await intakeRepo("claude-acme")).toBe(BETA);
});

it("no repo at all, or another account's repo: null", async () => {
  expect(await intakeRepo("claude-acme")).toBeNull();
  state("ACM-1", ALFA);
  expect(await intakeRepo("claude-beta")).toBeNull();
});
