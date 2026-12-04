// The Settings tab: per repository (one CTO per repo), the skill a Lead runs when it opens a pull request, or the
// default (the Lead's own pr-watch loop). Kept in <workflows root>/settings.json, the only file the dashboard writes.
// A save tells the live CTO of that repo with `hc send`; its address comes from hc on the server, never from the request.
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { canSend } from "./auth";
import { IDLE } from "./data";

const NO_LEAD = new Set(["ready", "running", "planning", "designing", "waiting_approval"]);
import { skillsRoot, workflowsRoot } from "./paths";
import { listCtos, sendText } from "./sources/herdr";
import { readStates } from "./sources/states";

export type Skill = { name: string; description: string };
export type SettingsError = "forbidden" | "unknown_skill" | "not_found" | "invalid_settings";
type Obj = Record<string, unknown>;

export const settingsFile = () => join(workflowsRoot(), "settings.json");

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Obj, key: string): Obj => (Object.hasOwn(o, key) && isObj(o[key]) ? (o[key] as Obj) : {});
const str = (v: unknown) => (typeof v === "string" ? v : null);

function unquote(v: string): string {
  if (/^".*"$/.test(v)) {
    try {
      return JSON.parse(v) as string;
    } catch {
      return v.slice(1, -1);
    }
  }
  return /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v;
}

// The top-level keys of a SKILL.md frontmatter. A value may go on over indented lines (a plain scalar, or a `>` / `|`
// block): they join into one line. Surrounding quotes are removed.
export function frontmatter(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let key: string | null = null;
  for (const line of /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1].split(/\r?\n/) ?? []) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1];
      out[key] = /^[>|][-+0-9]*$/.test(kv[2].trim()) ? "" : kv[2].trim();
    } else if (key && (line.trim() === "" || /^\s/.test(line))) out[key] = `${out[key]} ${line.trim()}`.trim();
    else key = null;
  }
  for (const k of Object.keys(out)) out[k] = unquote(out[k]);
  return out;
}

// Every <root>/<dir>/SKILL.md (a symlinked dir is followed; a broken one, or a dir without SKILL.md, is skipped),
// sorted by name. The name is the frontmatter `name`, else the dir name; the first of two equal names wins.
async function readSkills(): Promise<Skill[]> {
  const root = skillsRoot();
  let dirs: string[];
  try {
    dirs = await readdir(root);
  } catch {
    return [];
  }
  const found = await Promise.all(
    dirs
      .filter((d) => !d.startsWith("."))
      .sort()
      .map(async (dir) => {
        try {
          const fm = frontmatter(await readFile(join(root, dir, "SKILL.md"), "utf8"));
          return { name: fm.name || dir, description: fm.description ?? "" };
        } catch {
          return null;
        }
      }),
  );
  const skills = new Map<string, Skill>();
  for (const s of found) if (s && !skills.has(s.name)) skills.set(s.name, s);
  return [...skills.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// settings.json: {} when it does not exist; null when it is not a JSON object (or its `repos` is not one), or
// cannot be read. A null file is never overwritten.
async function readFileSettings(): Promise<Obj | null> {
  let text: string;
  try {
    text = await readFile(settingsFile(), "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : null;
  }
  try {
    const v: unknown = JSON.parse(text);
    return isObj(v) && (v.repos === undefined || isObj(v.repos)) ? v : null;
  } catch {
    return null;
  }
}

// The repos: each live CTO's (its name, the `where` label) and each state file's (the basename of `repo`), sorted.
// `leads`: the CTO's tickets that have a Lead at work (a `ready` or planning work order has none yet). A CTO without a `where` label (its name is its space) names no repo.
async function readRepos() {
  const [states, herdr] = await Promise.all([readStates(), listCtos()]);
  const ctos = new Map<string, { address: string; live: true; leads: number }>();
  for (const c of herdr.ctos) {
    if (c.name === c.space || ctos.has(c.name)) continue;
    const leads = states.filter((s) => s.type !== "cto" && s.space === c.space && !!s.lead && !IDLE.has(s.status) && !(s.kind === "work_order" && NO_LEAD.has(s.status))).length;
    ctos.set(c.name, { address: c.address, live: true, leads });
  }
  const names = new Set([...ctos.keys(), ...states.map((s) => (s.repo ? basename(s.repo) : "")).filter(Boolean)]);
  return [...names].sort().map((repo) => ({ repo, cto: ctos.get(repo) ?? null }));
}

// Reads only: no file is created, nothing is sent. `settingsError`: settings.json is not valid JSON, so every repo
// shows the default and a save is refused.
export async function getSettings() {
  const [repos, skills, file] = await Promise.all([readRepos(), readSkills(), readFileSettings()]);
  const saved = own(file ?? {}, "repos");
  return {
    repos: repos.map(({ repo, cto }) => {
      const e = own(saved, repo);
      return { repo, cto, onPrOpen: { skill: str(own(e, "onPrOpen").skill) }, updated: str(e.updated), by: str(e.by) };
    }),
    skills,
    settingsError: file ? null : ("invalid_json" as const),
  };
}

// Writes a temp file in the same dir, then renames it over `path`: a reader sees the old file or the new one.
async function writeAtomic(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, text, { flag: "wx" });
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

const loginOf = (headers: Headers | Record<string, string>) =>
  [...(headers instanceof Headers ? headers : Object.entries(headers))].find(([k]) => k.toLowerCase() === "tailscale-user-login")?.[1].trim();

// ponytail: one save at a time in this process; a second process that writes settings.json at the same moment can
// still lose an update (add a lock file if another writer appears).
let queue: Promise<unknown> = Promise.resolve();

// Refusals, in order: forbidden (before any hc call), unknown_skill, invalid_settings (no hc call), not_found. Then
// the entry of that repo becomes { ...its unknown keys, onPrOpen: { skill }, updated, by }, the rest of the file
// stays, and the repo's live CTO is told. A failed send keeps the save: notified false.
export async function saveRepoSetting(input: {
  repo: string;
  skill: string | null;
  headers: Headers | Record<string, string>;
}): Promise<{ ok: true; notified: boolean } | { error: SettingsError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const { repo, skill } = input;
  if (skill !== null && (typeof skill !== "string" || !(await readSkills()).some((s) => s.name === skill))) return { error: "unknown_skill" };
  const by = loginOf(input.headers) || "local";

  type Cto = Awaited<ReturnType<typeof readRepos>>[number]["cto"];
  const write = queue.then(async (): Promise<{ error: SettingsError } | { cto: Cto }> => {
    const file = await readFileSettings();
    if (!file) return { error: "invalid_settings" };
    const target = (await readRepos()).find((r) => r.repo === repo);
    if (!target) return { error: "not_found" };
    const repos = own(file, "repos");
    const entry = { ...own(repos, repo), onPrOpen: { skill }, updated: new Date().toISOString(), by };
    await writeAtomic(settingsFile(), `${JSON.stringify({ ...file, repos: { ...repos, [repo]: entry } }, null, 2)}\n`);
    return { cto: target.cto };
  });
  queue = write.catch(() => {});
  const r = await write;
  if ("error" in r) return r;
  if (!r.cto) return { ok: true, notified: false };
  try {
    await sendText(r.cto.address, `Settings changed: ${repo} · on PR open: ${skill === null ? "default pr-watch" : `/${skill}`}. Read ${settingsFile()}.`);
    return { ok: true, notified: true };
  } catch {
    return { ok: true, notified: false };
  }
}
