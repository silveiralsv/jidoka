// What the Work order page needs to show a goal.md or plan.md: its sections (the headings, with the slug each one
// gets as its id on the page) and the Obsidian forms of the templates turned into plain GFM. Both keep fenced code
// as it is and keep the line count, so a line of the converted text is the same line of the file.

export type Section = { level: number; title: string; slug: string; line: number }; // line: 1-based

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

// Each line with `true` when it is inside fenced code (the fence lines too). An open fence closes on a line of at
// least as many of the same character and nothing else.
function fenced(lines: string[]): boolean[] {
  let open: string | null = null;
  return lines.map((line) => {
    const f = FENCE.exec(line)?.[1];
    if (open) {
      if (f && f[0] === open[0] && f.length >= open.length && !line.trim().slice(f.length).trim()) open = null;
      return true;
    }
    if (f) open = f;
    return Boolean(f);
  });
}

// "02 Critérios de aceite" -> "02-criterios-de-aceite".
const slugOf = (title: string) =>
  title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// The ATX headings (`#` to `######` and a space), in order. A repeated slug gets -2, -3.
export function sectionsOf(markdown: string): Section[] {
  const lines = markdown.split(/\r?\n/);
  const code = fenced(lines);
  const seen = new Set<string>();
  const out: Section[] = [];
  lines.forEach((line, i) => {
    const h = !code[i] && /^(#{1,6}) +(.*?)(?: +#+)? *$/.exec(line);
    if (!h) return;
    const base = slugOf(h[2]) || "section";
    let slug = base;
    for (let n = 2; seen.has(slug); n++) slug = `${base}-${n}`;
    seen.add(slug);
    out.push({ level: h[1].length, title: h[2], slug, line: i + 1 });
  });
  return out;
}

// `[[target|label]]` / `[[target\|label]]` -> label, `[[target]]` and an embed `![[target|size]]` -> target;
// `> [!type] Title` -> `> **Title**`; a block id at a line end (` ^rf1`) removed. Fenced code is not changed.
export function obsidianToMarkdown(markdown: string): string {
  const lines = markdown.split("\n");
  const code = fenced(lines);
  return lines
    .map((line, i) => {
      if (code[i]) return line;
      return line
        .replace(/^(\s*(?:>\s*)+)\[!([\w-]+)\][+-]?\s*(.*)$/, (_, quote: string, type: string, title: string) =>
          `${quote}**${title.trim() || type[0].toUpperCase() + type.slice(1)}**`,
        )
        .replace(/(!?)\[\[([^\]]*?)(?:\\?\|([^\]]*))?\]\]/g, (_, embed: string, target: string, label?: string) => (!embed && label) || target)
        .replace(/(^|\s+)\^[\w-]+\s*$/, "");
    })
    .join("\n");
}
