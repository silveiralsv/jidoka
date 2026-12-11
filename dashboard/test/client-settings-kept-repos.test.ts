// lib/client-settings.ts saveClient: a repo the account already has stays valid when its folder is gone, so adding or
// removing another repo still saves; a new repo must still be an existing folder.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const LOCAL = { host: "127.0.0.1:4400" };
let root: string;
let W: string;
let home: string;

beforeEach(() => {
  root = realTmp("jidoka-kept-repos-");
  W = join(root, "workflows");
  home = join(root, "home");
  for (const d of [W, join(home, "www", "app-beta"), join(home, ".claude-acme", "projects")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients: { "claude-acme": { repos: ["/Users/dev/www/app-alfa"] } } }));
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(home, ".claude-acme"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("keeps a saved repo whose folder is gone while another repo is added; a new missing folder is still bad_input", async () => {
  const { saveClient } = await import("../lib/client-settings");
  const save = (repos: string[]) => saveClient({ account: "claude-acme", repos, headers: LOCAL });

  expect(await save(["/Users/dev/www/app-alfa", "~/www/app-beta"])).toEqual({ ok: true });
  expect(JSON.parse(readFileSync(join(W, "settings.json"), "utf8")).clients["claude-acme"].repos).toEqual(["/Users/dev/www/app-alfa", join(home, "www", "app-beta")]);
  expect(await save(["/Users/dev/www/app-alfa", "/Users/dev/www/app-gama"])).toEqual({ error: "bad_input" });
});
