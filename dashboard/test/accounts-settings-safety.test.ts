// Safety net for JIDOKA-ENXUTO P7: how lib/accounts.ts reads settings.json today (`clients.<account>.repos[]`), the
// part that P7 moves behind lib/client-settings.ts. accounts.test.ts covers a good file; these cover a broken one.
// They pass before P7 and must keep passing after it.
//
// Fixture homes (fixtures/enxuto/homes; HOME is /Users/dev): the transcripts say app-alfa is `claude` and app-gama is
// `claude-acme`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountOfRepo } from "../lib/accounts";
import { FIXTURES } from "./helpers";

const HOMES = `${FIXTURES}enxuto/homes`;
const tmp = mkdtempSync(join(tmpdir(), "enxuto-accounts-safety-"));
let n = 0;
// A fresh workflows root whose settings.json holds exactly `text`.
function settings(text: string) {
  const dir = join(tmp, `wf-${++n}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "settings.json"), text);
  vi.stubEnv("JIDOKA_WORKFLOWS", dir);
}

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOMES}/claude,${HOMES}/claude-acme,${HOMES}/claude-beta`);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("accounts: a broken settings.json gives no explicit entry, and the transcripts decide", () => {
  for (const [name, text] of [
    ["not JSON", "{ clients: "],
    ["a JSON array", "[]"],
    ["JSON null", "null"],
    ["clients is a string", JSON.stringify({ clients: "claude-acme" })],
    ["clients is null", JSON.stringify({ clients: null })],
    ["the client entry is not an object", JSON.stringify({ clients: { "claude-acme": "~/www/app-alfa" } })],
    ["repos is not an array", JSON.stringify({ clients: { "claude-acme": { repos: "~/www/app-alfa" } } })],
    ["the repo is not a string", JSON.stringify({ clients: { "claude-acme": { repos: [42, null, { path: "~/www/app-alfa" }] } } })],
  ])
    it(`${name}: never throws, the account comes from the transcripts`, async () => {
      settings(text);
      expect(await accountOfRepo("/Users/dev/www/app-alfa")).toBe("claude");
      expect(await accountOfRepo("/Users/dev/www/app-gama")).toBe("claude-acme");
    });

  it("a trailing slash in the entry is the same repo", async () => {
    settings(JSON.stringify({ clients: { "claude-acme": { repos: ["/Users/dev/www/app-alfa/"] } } }));
    expect(await accountOfRepo("/Users/dev/www/app-alfa")).toBe("claude-acme");
    expect(await accountOfRepo("~/www/app-alfa/")).toBe("claude-acme");
  });

  it("the string entries of a repos list count; the other entries are skipped", async () => {
    settings(JSON.stringify({ clients: { "claude-beta": { repos: [7, "~/www/app-gama"] } } }));
    expect(await accountOfRepo("/Users/dev/www/app-gama")).toBe("claude-beta");
  });
});
