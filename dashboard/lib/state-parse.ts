// The state.md parser: frontmatter fields, the Log, the files touched, the ticket's link and its PR. Pure: no I/O.

export type LogLine = { at: Date | null; text: string };

// The frontmatter fields as written (quotes off), plus what the parser derives from the whole file.
export type ParsedState = Record<string, string | undefined> & {
  url: string | null;
  title: string | null;
  source: string | null;
  pr: string | null;
  prField: string | null; // the URL in the frontmatter `pr:` only: the pull request of this round of work
  updatedAt: Date | null;
  log: LogLine[];
  last: LogLine | null;
  files: number;
};

const TIME = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?(Z|[+-]\d\d(?::?\d\d)?)?$/;

// ISO 8601 as Leads write it: no offset is local time, "-03" means "-03:00".
export function parseTime(s: string | null | undefined): Date | null {
  const m = TIME.exec(s ?? "");
  if (!m) return null;
  const [, y, mo, d, h, mi, sec = "0", zone] = m;
  if (!zone) return new Date(+y, +mo - 1, +d, +h, +mi, +sec);
  let ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec);
  if (zone !== "Z") {
    const digits = zone.slice(1).replace(":", "");
    ms -= (zone[0] === "-" ? -1 : 1) * (+digits.slice(0, 2) * 60 + +(digits.slice(2) || 0)) * 60000;
  }
  return new Date(ms);
}

// A Linear issue or Shortcut story URL; it ends before any "#..." or "?...".
const TRACKER = /https:\/\/(?:linear\.app\/[\w-]+\/issue\/([a-z0-9]+-\d+)|app\.shortcut\.com\/[\w-]+\/story\/(\d+))(?:\/([\w-]+))?/gi;

// The ticket's link and title: frontmatter `url:` and `title:` win. Else the first tracker URL in
// the text whose id is this ticket, titled from its slug. A URL of another ticket is never used.
function link(fields: Record<string, string | undefined>, text: string) {
  const id = (fields.ticket ?? "").toLowerCase();
  const m = [...text.matchAll(TRACKER)].find((m) => (m[1] ? m[1].toLowerCase() === id : m[2] === /^(?:sc-)?(\d+)$/.exec(id)?.[1]));
  const url = /^https?:\/\/\S+$/.test(fields.url ?? "") ? fields.url! : (m?.[0] ?? null);
  const title = fields.title || (m?.[3] ? m[3].replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : null);
  const host = /^https?:\/\/([^/?#:]+)/.exec(url ?? "")?.[1]?.toLowerCase();
  const source = !host ? null : host === "linear.app" ? "Linear" : /(^|\.)shortcut\.com$/.test(host) ? "Shortcut" : host;
  return { url, title, source };
}

// A state.md: frontmatter fields, the Log as { at, text }, and how many files it touched.
// `ticket`: the id when the frontmatter has none (the folder name).
export function parseState(text: string, ticket?: string): ParsedState {
  const lines = text.split(/\r?\n/);
  const fields: Record<string, string | undefined> = {};
  let body = 0;
  if (lines[0]?.trim() === "---") {
    for (body = 1; body < lines.length && lines[body].trim() !== "---"; body++) {
      const m = /^([\w-]+):\s*(.*)$/.exec(lines[body]);
      if (m) fields[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
    }
    body++;
  }
  fields.ticket ||= ticket;
  const sections: Record<string, string[]> = {};
  let bullets: string[] | null = null;
  for (const l of lines.slice(body)) {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) bullets = sections[h[1]] ??= [];
    else if (bullets && /^\s*- /.test(l)) bullets.push(l.replace(/^\s*- /, "").trim());
  }
  const log = (sections.Log ?? []).map((b): LogLine => {
    const m = /^(\S+)\s+(.*)$/.exec(b);
    const at = m && parseTime(m[1]);
    return at ? { at, text: m[2] } : { at: null, text: b };
  });
  return Object.assign(fields, {
    ...link(fields, text),
    // Frontmatter `pr:` wins; Leads from before that field, or that left `pr: none`, have the URL only in the log.
    pr: prUrl(fields.pr) ?? prUrl(text),
    prField: prUrl(fields.pr),
    updatedAt: parseTime(fields.updated),
    log,
    last: log.at(-1) ?? null,
    // "- none", "- none (investigation only)" and "- specs next to each" are not files.
    files: (sections["Files touched"] ?? []).filter((b) => b.includes("/")).length,
  });
}

// The last pull request URL in the text.
export const prUrl = (text: string | null | undefined): string | null => (text ?? "").match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)?.at(-1) ?? null;
