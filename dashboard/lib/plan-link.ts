// What the "Planejar" input does with a pasted link: the ticket, title and URL of the work order, and the account the
// link suggests. A Linear or Shortcut URL of a workspace saved with an account's token of that tracker is resolved with
// that token (a Linear issue or a Shortcut story; a Linear project or a Shortcut epic and its number of children); any
// other http(s) URL becomes a loose work order named from its path (a Shortcut one keeps its sc-<id> ticket). Reads only.
import type { Account } from "./accounts";
import { LinearError, parseLinearUrl, type createLinear } from "./linear";
import type { ParentRef } from "./parent-match";
import type { Workspace } from "./secrets";
import { parseShortcutUrl, ShortcutError, type createShortcut } from "./shortcut";

export type PlanLink = {
  ticket: string; // a safe folder name
  title: string;
  url: string;
  kind: "issue" | "project" | "other";
  suggestedAccount: string | null;
  children: number | null; // a project's issues
} & ParentRef; // an issue's parent issue or story, Linear project and Shortcut epic, when it has them
export type PlanLinkError = "bad_url" | "not_found" | "linear_auth" | "linear_unavailable" | "shortcut_auth" | "shortcut_unavailable";

export type LinkDeps = {
  listAccounts: () => Promise<Account[]>;
  linearWorkspace: (account: string) => Promise<Workspace | null>;
  linearToken: (account: string) => Promise<string | null>;
  createLinear: typeof createLinear;
  shortcutWorkspace: (account: string) => Promise<Workspace | null>;
  shortcutToken: (account: string) => Promise<string | null>;
  createShortcut: typeof createShortcut;
};

const MAX_URL = 2000;
const ID = /^[A-Za-z]+-\d+$/;

// A project's ticket: P-<NAME>, uppercase, accents dropped, every other run of characters one dash, at most 40 after P-.
export function projectTicket(name: string) {
  const slug = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `P-${slug || "PROJECT"}`;
}

// Another URL: the title from the last path segment (dashes as spaces), else the host; the ticket from the last segment
// that looks like an id, else from the title. Every ticket matches ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$.
function otherLink(u: URL, url: string): PlanLink {
  const segments = u.pathname.split("/").filter(Boolean);
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const last = segments.at(-1);
  const title = (last ? decode(last).replace(/-/g, " ").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim() : "") || u.host;
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64).replace(/-+$/, "");
  const ticket = segments.findLast((s) => ID.test(s))?.slice(0, 64) || safe(title) || safe(u.host) || "link";
  return { ticket, title, url, kind: "other", suggestedAccount: null, children: null };
}

export async function resolveLink(url: string, deps: LinkDeps): Promise<PlanLink | { error: PlanLinkError }> {
  // Any whitespace or control character: the URL parser would drop a line break without a word.
  if (typeof url !== "string" || !url || url.length > MAX_URL || /[\s\u0000-\u001f\u007f]/.test(url)) return { error: "bad_url" };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { error: "bad_url" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { error: "bad_url" };

  const lin = parseLinearUrl(url);
  const sc = lin ? null : parseShortcutUrl(url);
  const ref = lin ?? sc;
  if (!ref) return otherLink(u, url);
  const loose = sc ? { ...otherLink(u, url), ticket: sc.kind === "story" ? `sc-${sc.id}` : `sc-epic-${sc.id}` } : otherLink(u, url);
  // The first account, in listAccounts order, whose saved workspace of the link's tracker is the link's.
  const savedWorkspace = sc ? deps.shortcutWorkspace : deps.linearWorkspace;
  let suggested: string | null = null;
  for (const a of await deps.listAccounts())
    if ((await savedWorkspace(a.name))?.urlKey === ref.workspace) {
      suggested = a.name;
      break;
    }
  const token = suggested && (await (sc ? deps.shortcutToken : deps.linearToken)(suggested));
  if (!token) return { ...loose, suggestedAccount: suggested };

  try {
    const r = sc ? await deps.createShortcut({ token }).resolveUrl(url) : await deps.createLinear({ token }).resolveUrl(url);
    if (!r) return { error: "not_found" };
    if (r.kind === "issue") {
      const up: ParentRef = r; // a null or empty one is left undefined

      return {
        ticket: r.identifier,
        title: r.title,
        url: r.url,
        kind: "issue",
        suggestedAccount: suggested,
        children: null,
        parent: up.parent || undefined,
        project: up.project || undefined,
        epic: up.epic || undefined,
      };
    }
    // A Shortcut epic has its own id (sc-epic-<id>); a Linear project is named from its title.
    const ticket = "identifier" in r ? r.identifier : projectTicket(r.name);
    return { ticket, title: r.name, url: r.url, kind: "project", suggestedAccount: suggested, children: r.issues.length };
  } catch (e) {
    if (sc) return { error: e instanceof ShortcutError && e.kind === "auth" ? "shortcut_auth" : "shortcut_unavailable" };
    return { error: e instanceof LinearError && e.kind === "auth" ? "linear_auth" : "linear_unavailable" };
  }
}
