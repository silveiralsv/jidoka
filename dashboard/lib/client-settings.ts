// The one reader of settings.json for the client model: `clients.<account>.{repos[], maxParallel, autoIntake}` and each
// repo's post-PR skill, `repos.<basename>.onPrOpen.skill`. Reads only: a missing or broken file, or a value of the wrong
// type, gives the defaults and never throws.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { expandHome } from "./paths";
import { settingsFile } from "./settings";

export type Client = { repos: string[]; maxParallel: number; autoIntake: boolean };
export type ClientSettings = {
  client: (account: string) => Client;
  repoClient: Map<string, string>; // normalized repo path -> account
  onPrOpen: (repo: string) => string | null;
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
// Own keys only: `__proto__` or `constructor` is never a client or a repo.
const own = (o: Obj, key: string): Obj => (Object.hasOwn(o, key) && isObj(o[key]) ? (o[key] as Obj) : {});

// `~/www/app` and `/Users/dev/www/app/` are the same repo.
export const normRepo = (repo: string) => expandHome(repo).replace(/\/+$/, "");

// The skill goes into the Lead's prompt: a plain or plugin skill name, nothing else.
const SKILL = /^[a-z0-9][a-z0-9:_-]*$/;

export async function readClientSettings(): Promise<ClientSettings> {
  let file: unknown = null;
  try {
    file = JSON.parse(await readFile(settingsFile(), "utf8"));
  } catch {}
  const root = isObj(file) ? file : {};
  const clients = own(root, "clients");
  const repos = own(root, "repos");

  const client = (account: string): Client => {
    const c = own(clients, account);
    const n = c.maxParallel;
    return {
      repos: Array.isArray(c.repos) ? c.repos.filter((r): r is string => typeof r === "string") : [],
      maxParallel: typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 3,
      autoIntake: c.autoIntake === true,
    };
  };
  const repoClient = new Map<string, string>();
  for (const account of Object.keys(clients)) for (const r of client(account).repos) repoClient.set(normRepo(r), account);

  return {
    client,
    repoClient,
    onPrOpen: (repo) => {
      const skill = own(own(repos, basename(repo)), "onPrOpen").skill;
      return typeof skill === "string" && SKILL.test(skill) ? skill : null;
    },
  };
}
