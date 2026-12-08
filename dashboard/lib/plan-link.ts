// What the "Planejar" input does with a pasted link: the ticket, title and URL of the work order, and the account the
// link suggests. A Linear URL of a workspace saved with an account's token is resolved with that token (an issue, or a
// project and its number of issues); any other http(s) URL becomes a loose work order named from its path. Reads only.
import type { Account } from "./accounts";
import { LinearError, parseLinearUrl, type createLinear } from "./linear";
import type { Workspace } from "./secrets";

export type PlanLink = {
  ticket: string; // a safe folder name
  title: string;
  url: string;
  kind: "issue" | "project" | "other";
  suggestedAccount: string | null;
  children: number | null; // a project's issues
};
export type PlanLinkError = "bad_url" | "not_found" | "linear_auth" | "linear_unavailable";

export type LinkDeps = {
  listAccounts: () => Promise<Account[]>;
  linearWorkspace: (account: string) => Promise<Workspace | null>;
  linearToken: (account: string) => Promise<string | null>;
  createLinear: typeof createLinear;
};

const MAX_URL = 2000;
const ID = /^[A-Za-z]+-\d+$/;

// A project's ticket: P-<NAME>, uppercase, accents dropped, every other run of characters one dash, at most 40 after P-.
function projectTicket(name: string) {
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

  const ref = parseLinearUrl(url);
  if (!ref) return otherLink(u, url);
  // The first account, in listAccounts order, whose saved workspace is the link's.
  let suggested: string | null = null;
  for (const a of await deps.listAccounts())
    if ((await deps.linearWorkspace(a.name))?.urlKey === ref.workspace) {
      suggested = a.name;
      break;
    }
  const token = suggested && (await deps.linearToken(suggested));
  if (!token) return { ...otherLink(u, url), suggestedAccount: suggested };

  try {
    const r = await deps.createLinear({ token }).resolveUrl(url);
    if (!r) return { error: "not_found" };
    return r.kind === "issue"
      ? { ticket: r.identifier, title: r.title, url: r.url, kind: "issue", suggestedAccount: suggested, children: null }
      : { ticket: projectTicket(r.name), title: r.name, url: r.url, kind: "project", suggestedAccount: suggested, children: r.issues.length };
  } catch (e) {
    return { error: e instanceof LinearError && e.kind === "auth" ? "linear_auth" : "linear_unavailable" };
  }
}
