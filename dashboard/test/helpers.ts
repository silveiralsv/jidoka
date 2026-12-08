// Shared fixture paths, the fixed "now" and fake command runners for the tests.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const VAULT = `${FIXTURES}vault/`;
// 2026-12-01 18:00 at -03:00. With days = 14 the period is 2026-11-18 .. 2026-12-01 (local days, today included).
export const NOW = new Date("2026-12-01T18:00:00-03:00");
export const SP_GAMA = "sp0a1b2c3d4e5f60718293a4b5c6d7e8f9";

// The runner contract of lib/sources/herdr.ts: run a command, resolve with its stdout.
export type Run = (cmd: string, args: string[]) => Promise<string>;

// The tool is not installed: what child_process reports.
export const missing: Run = async (cmd) => {
  throw Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" });
};

// The tool exists but fails (exit code 1).
export const failing: Run = async (cmd) => {
  throw Object.assign(new Error(`${cmd}: To get started with GitHub CLI, please run:  gh auth login`), { code: 1 });
};

// Every file under `dir` (symlinks not followed), relative path -> content ("<symlink>" for a symlink).
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    const st = lstatSync(join(dir, rel));
    if (st.isFile()) out[rel] = readFileSync(join(dir, rel), "utf8");
    else if (st.isSymbolicLink()) out[rel] = "<symlink>";
  }
  return out;
}
