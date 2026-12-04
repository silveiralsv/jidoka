// Shared fixture paths, the fixed "now" and recorded command runners for the tests.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const VAULT = `${FIXTURES}vault/`;
// 2026-12-01 18:00 at -03:00. With days = 14 the period is 2026-11-18 .. 2026-12-01 (local days, today included).
export const NOW = new Date("2026-12-01T18:00:00-03:00");
export const SP_GAMA = "sp0a1b2c3d4e5f60718293a4b5c6d7e8f9";
export const SP_ALFA = "sp9f8e7d6c5b4a39281706f5e4d3c2b1a0";

// The runner contract of lib/sources/herdr.ts and lib/sources/github.ts: run a command, resolve with its stdout.
export type Run = (cmd: string, args: string[]) => Promise<string>;

const read = (p: string) => readFileSync(FIXTURES + p, "utf8");

// The tool is not installed: what child_process reports.
export const missing: Run = async (cmd) => {
  throw Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" });
};

// The tool exists but fails (exit code 1, for example gh without login).
export const failing: Run = async (cmd) => {
  throw Object.assign(new Error(`${cmd}: To get started with GitHub CLI, please run:  gh auth login`), { code: 1 });
};

// Recorded `hc ls --json` and `hc get <address> --json`.
export const hcRecorded: Run = async (cmd, args) => {
  if (cmd === "hc" && args[0] === "ls") return read("herdr/ls.json");
  if (cmd === "hc" && args[0] === "get") return read(`herdr/get-${args[1]}.json`);
  throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
};

// Recorded `gh search prs ... --json ...` and `gh pr view <number> -R <owner/repo> --json ...`.
// Every call is pushed to `calls`.
export function ghRecorded(calls: string[][] = []): Run {
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "gh" && args[0] === "search" && args[1] === "prs") return read("github/search.json");
    if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
      const url = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(args[2]);
      const flag = args.findIndex((a) => a === "-R" || a === "--repo" || a.startsWith("--repo="));
      const repo = url?.[1] ?? (args[flag]?.startsWith("--repo=") ? args[flag].slice(7) : args[flag + 1]);
      const number = url?.[2] ?? args[2];
      return read(`github/view-${repo.replace("/", "-")}-${number}.json`);
    }
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
}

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
