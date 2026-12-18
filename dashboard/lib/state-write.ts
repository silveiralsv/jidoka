// The scheduler's only write to a state.md: sets frontmatter fields, refreshes `updated:` and appends one Log line.
// `keepUpdated` leaves `updated:` as it is: the queue order reads it as the ticket's age, so a pause or a resume must
// not move the ticket to the back of the queue.
// Every other byte stays, so lib/state-parse.ts and the other Mac still read the file (RNF4). The write goes
// through a temp file and a rename in the same folder: a reader sees the old file or the new one, never half of it.
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export type StateChange = { fields?: Record<string, string>; log?: string; keepUpdated?: boolean };

const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");

// `date +%FT%T%z` in local time: 2026-12-07T19:30:00-0300.
export function stamp(d: Date) {
  const off = -d.getTimezoneOffset();
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off < 0 ? "-" : "+"}${pad(Math.trunc(off / 60))}${pad(off % 60)}`
  );
}

function edit(text: string, change: StateChange, now: Date) {
  const lines = text.split("\n");
  const end = lines[0].trim() === "---" ? lines.findIndex((l, i) => i > 0 && l.trim() === "---") : -1; // as the parser reads it
  if (end < 0) throw new Error("no frontmatter");
  const t = stamp(now);

  // Every line of a field is replaced (the parser keeps the last one); a missing field goes at the end.
  const missing: string[] = [];
  for (const [key, value] of Object.entries(change.keepUpdated ? { ...change.fields } : { ...change.fields, updated: t })) {
    const re = new RegExp(`^${key}:(\\s|$)`);
    let found = false;
    for (let i = 1; i < end; i++)
      if (re.test(lines[i])) {
        lines[i] = `${key}: ${value}`;
        found = true;
      }
    if (!found) missing.push(`${key}: ${value}`);
  }
  lines.splice(end, 0, ...missing);
  if (!change.log) return lines.join("\n");

  const entry = `- ${t} ${change.log}`;
  const head = lines.findLastIndex((l) => /^##\s+Log\s*$/.test(l));
  if (head < 0) {
    const out = lines.join("\n");
    return `${out}${out.endsWith("\n\n") ? "" : out.endsWith("\n") ? "\n" : "\n\n"}## Log\n\n${entry}\n`;
  }
  // Right after the section's last non-empty line, before the blank line of a following section.
  let last = head;
  for (let i = head + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) if (lines[i].trim()) last = i;
  lines.splice(last + 1, 0, ...(last === head ? ["", entry] : [entry]));
  return lines.join("\n");
}

export async function updateState(file: string, change: StateChange, now: Date): Promise<void> {
  for (const [key, value] of Object.entries(change.fields ?? {}))
    if (!/^[a-z_]+$/.test(key) || /[\r\n]/.test(value)) throw new Error(`invalid field: ${JSON.stringify(key)}`);
  if (change.log !== undefined && /[\r\n]/.test(change.log)) throw new Error("invalid log: more than one line");

  // A Lead may write the same file meanwhile: when it changed under us, start over from its new text.
  // ponytail: a write that lands between the last check and the rename is still lost; a shared lock file would close it.
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await readFile(file, "utf8");
    const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${Date.now()}.tmp`);
    try {
      await writeFile(tmp, edit(before, change, now), { flag: "wx" });
      if ((await readFile(file, "utf8")) === before) {
        await rename(tmp, file);
        return;
      }
    } finally {
      await rm(tmp, { force: true });
    }
  }
  throw new Error("the state file kept changing during the write");
}
