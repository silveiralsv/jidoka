// Roots of every source, read from env at call time (tests change them between calls).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const home = () => homedir();

export const expandHome = (p: string) => (p === "~" ? home() : p.startsWith("~/") ? join(home(), p.slice(2)) : p);

// <root>/<TICKET>/state.md
export const workflowsRoot = () => expandHome(process.env.JIDOKA_WORKFLOWS || join(home(), "claude-workflows"));

// <root>/<skill>/SKILL.md: JIDOKA_SKILLS_DIR, else ${CLAUDE_CONFIG_DIR:-~/.claude}/skills.
export const skillsRoot = () =>
  expandHome(process.env.JIDOKA_SKILLS_DIR || join(process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude"), "skills"));

// The Obsidian vault, or null when unset.
export const vaultRoot = () => (process.env.JIDOKA_VAULT ? expandHome(process.env.JIDOKA_VAULT) : null);

// The account of a Claude home: ~/.claude is `claude`, ~/.claude-acme is `claude-acme`.
export const accountName = (home: string) => basename(home).replace(/^\./, "");

// Claude config dirs: JIDOKA_CLAUDE_HOMES (comma-separated), else every ~/.claude* dir with projects/.
export function claudeHomes(): string[] {
  const env = process.env.JIDOKA_CLAUDE_HOMES;
  if (env) return env.split(",").map((s) => s.trim()).filter(Boolean).map(expandHome);
  try {
    return readdirSync(home())
      .filter((n) => n.startsWith(".claude"))
      .map((n) => join(home(), n))
      .filter((d) => existsSync(join(d, "projects")));
  } catch {
    return [];
  }
}
