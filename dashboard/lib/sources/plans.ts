// $JIDOKA_VAULT/<repo>/{Tickets,Projetos,Projects}/<folder>/plan.md, with the AC ids of the goal.md next to it.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseState as parseStateJs } from "../../../herdr/mods/cto-board/parse.js";
import { vaultRoot } from "../paths";

export type PlanFile = {
  path: string;
  goalPath: string;
  repo: string;
  ticket: string | null;
  title: string;
  kind: string;
  status: string;
  updatedAt: Date | null;
  acs: string[];
};

// The frontmatter reader of the CTO board's parser.
const frontmatter = parseStateJs as unknown as (text: string, ticket: string) => Record<string, string | undefined> & { updatedAt: Date | null };

const KINDS = ["Tickets", "Projetos", "Projects"];
const cache = new Map<string, { key: string; value: unknown }>();

// A file read again only when its mtime or size changes; null when missing.
async function cached<T>(file: string, parse: (text: string) => T): Promise<T | null> {
  try {
    const st = await stat(file);
    const key = `${st.mtimeMs}:${st.size}`;
    const hit = cache.get(file);
    if (hit?.key === key) return hit.value as T;
    const value = parse(await readFile(file, "utf8"));
    cache.set(file, { key, value });
    return value;
  } catch {
    return null;
  }
}

const dirs = async (dir: string) => {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name);
  } catch {
    return [];
  }
};

// Unique AC ids, in number order.
const acIds = (text: string) =>
  [...new Set(text.match(/\bAC\d+\b/g) ?? [])].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));

export async function readPlans(): Promise<{ available: boolean; plans: PlanFile[] }> {
  const vault = vaultRoot();
  if (!vault) return { available: false, plans: [] };
  try {
    if (!(await stat(vault)).isDirectory()) return { available: false, plans: [] };
  } catch {
    return { available: false, plans: [] };
  }
  const found = await Promise.all(
    (await dirs(vault)).flatMap((repo) =>
      KINDS.map(async (kind) =>
        Promise.all(
          (await dirs(join(/*turbopackIgnore: true*/ vault, repo, kind))).map(async (folder) => {
            const path = join(vault, repo, kind, folder, "plan.md");
            const goalPath = join(vault, repo, kind, folder, "goal.md");
            const fm = await cached(path, (text) => frontmatter(text, ""));
            if (!fm) return null;
            return {
              path,
              goalPath,
              repo,
              ticket: fm.ticket || null,
              title: fm.title || folder,
              kind: fm.kind || "ticket",
              status: fm.status || "",
              updatedAt: fm.updatedAt,
              acs: (await cached(goalPath, acIds)) ?? [],
            } satisfies PlanFile;
          }),
        ),
      ),
    ),
  );
  return { available: true, plans: found.flat().filter((p): p is PlanFile => p !== null) };
}
