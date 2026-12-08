// The text messages of a Claude Code JSONL transcript (no tool calls, no thinking), and the transcript of a Herdr
// terminal: <configDir>/projects/<slug of cwd>/<session>.jsonl. Files can be hundreds of MB: they are streamed line by
// line with the usage reader's helpers, never read whole.
import { join } from "node:path";
import { linesWith, subdirs } from "./usage";

export type Message = { id: string; role: "user" | "assistant"; text: string; at: Date | null };

// Blocks the harness adds to a user message; the user never typed them. A message made only of them is not shown.
const WRAPPER =
  /<(system-reminder|command-message|command-name|command-args|local-command-caveat|local-command-stdout|local-command-stderr|task-notification|bash-input|bash-stdout|bash-stderr|launch-selected-element)>[\s\S]*?<\/\1>/g;

const dateOf = (v: unknown): Date | null => {
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

type Block = { type?: string; text?: string };

// The text blocks of a line's content, wrappers stripped, empty ones dropped, joined by a blank line.
function textOf(content: unknown, strip: boolean): string {
  const blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  return blocks
    .map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : ""))
    .map((t) => (strip ? t.replace(WRAPPER, "") : t).trim())
    .filter(Boolean)
    .join("\n\n");
}

// The user and assistant text messages, in file order. Claude Code writes one line per content block of a response,
// all with the same message.id: they become one message, dated by its first line. `limit`: keep the last n.
export async function readMessages(file: string, { limit }: { limit?: number } = {}): Promise<Message[]> {
  const out: Message[] = [];
  let responseId = ""; // the response being read, and the time of its first line
  let responseAt: Date | null = null;
  try {
    // Every user and assistant line has "role"; the other lines (snapshots, queue operations) are skipped by bytes.
    for await (const line of linesWith(file, '"role":"')) {
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue; // a broken line, or the last one half-written
      }
      // Meta lines, subagent lines, compaction summaries and task notifications are the harness talking, not the chat.
      if (!o || o.isMeta || o.isSidechain || o.isCompactSummary || o.origin?.kind === "task-notification") continue;
      const at = dateOf(o.timestamp);
      if (o.type === "user") {
        const text = textOf(o.message?.content, true);
        if (text) out.push({ id: o.uuid || String(out.length), role: "user", text, at });
      } else if (o.type === "assistant") {
        const id: string = o.message?.id || o.uuid || String(out.length);
        if (responseId !== id) [responseId, responseAt] = [id, at];
        const text = textOf(o.message?.content, false);
        if (!text) continue;
        const last = out.at(-1);
        if (last?.role === "assistant" && last.id === id) last.text += `\n\n${text}`;
        else out.push({ id, role: "assistant", text, at: responseAt });
      }
    }
  } catch {
    // missing (the chat just opened) or unreadable: no messages yet
  }
  return limit ? out.slice(-limit) : out;
}

// The time of a file's first timestamped line. Reading stops there.
async function firstTimestamp(file: string): Promise<number | null> {
  try {
    for await (const line of linesWith(file, '"timestamp":"')) {
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const at = dateOf(o?.timestamp);
      if (at) return at.getTime();
    }
  } catch {
    // unreadable: never the chat
  }
  return null;
}

// The folder Claude Code keeps the sessions of a launch cwd in, under <configDir>/projects: the cwd with every character
// that is not a letter, digit or "-" turned into "-". The only place that knows the rule.
export const projectSlug = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, "-");

// The session file of a terminal started in `cwd` at `createdMs`: the one whose first timestamped line is the earliest
// at or after created - 5 s. Subagent transcripts live in subfolders and are never picked.
// ponytail: a guess by time; after /clear or a resume it still returns the first session. P4 records the exact one.
export async function findTranscript({
  configDir,
  cwd,
  createdMs,
}: {
  configDir: string;
  cwd: string;
  createdMs: number;
}): Promise<string | null> {
  const dir = join(configDir, "projects", projectSlug(cwd));
  let best: string | null = null;
  let bestAt = Infinity;
  for (const e of await subdirs(dir)) {
    if (!e.isFile() || !e.name.endsWith(".jsonl")) continue;
    const file = join(dir, e.name);
    const at = await firstTimestamp(file);
    if (at !== null && at >= createdMs - 5_000 && at < bestAt) {
      best = file;
      bestAt = at;
    }
  }
  return best;
}
