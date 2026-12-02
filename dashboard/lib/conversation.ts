// The talk on a Claude Code screen (`hc read`): the CTO's prose ("⏺" lines that are not tool calls) and the
// messages it got ("❯" lines), in screen order. Tool calls with their "⎿" results, spinners and the footer are dropped.
export type Entry = { role: "cto" | "you"; text: string };

const TOOL = /^⏺ [A-Za-z][\w.:-]*\(/; // ⏺ Bash( ... ⏺ Agent(
const MCP = /^⏺ [\w.-]+ - [\w.-]+ \(MCP\)\(/; // ⏺ linear - list_issues (MCP)(
// Lines that end a block and are dropped: the spinner frames ("✻ Worked for 5s"), tool results, "Ran 2 shell commands".
const CLOSE = /^([✢✳✶✻✽]|\s*⎿|\s*Ran \d+ shell commands?\b)/;

export function extractConversation(screen: string, opts: { since?: string } = {}): Entry[] {
  const entries: Entry[] = [];
  let block: { role: Entry["role"] | null; lines: string[] } | null = null; // role null: a tool call, dropped
  const close = () => {
    if (block?.role) {
      const lines = [...block.lines];
      while (lines.at(-1) === "") lines.pop();
      entries.push({ role: block.role, text: lines.join("\n") });
    }
    block = null;
  };
  for (const raw of screen.replace(/ /g, " ").split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^─{3,}/.test(line)) break; // the footer rule
    if (line.startsWith("⏺ ")) {
      close();
      block = TOOL.test(line) || MCP.test(line) ? { role: null, lines: [] } : { role: "cto", lines: [line.slice(2)] };
    } else if (line.startsWith("❯")) {
      close();
      const text = line.slice(1).trim();
      if (text) block = { role: "you", lines: [text] };
    } else if (CLOSE.test(line)) close();
    else if (block) block.lines.push(line.replace(/^ {1,2}/, ""));
  }
  close();
  if (opts.since === undefined) return entries;
  const since = opts.since;
  const last = entries.findLastIndex((e) => e.role === "you" && e.text.startsWith(since));
  return last < 0 ? [] : entries.slice(last + 1);
}

// The talk about one ask: the user's "Re: <id> · ..." messages, each with at most the first 2 CTO entries after it
// (later CTO talk before the next user message is about other work). Other user messages (other ids, hc messages
// from Leads) and their answers are left out.
export function forAsk(entries: Entry[], id: string): Entry[] {
  let mine = false;
  let answers = 0;
  return entries.filter((e) => {
    if (e.role === "cto") return mine && ++answers <= 2;
    mine = e.text.startsWith(`Re: ${id} ·`);
    answers = 0;
    return mine;
  });
}
