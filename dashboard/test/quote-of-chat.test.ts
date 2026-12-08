// CHAT-QUOTE: a quote of a passage of a chat message, besides goal.md and plan.md. Its `file` is the literal "chat",
// its section is always "". lib/chats.ts formats it with no header line (only the excerpt's `> ` lines), lib/citation.ts
// builds it from a selection, lib/chat-view.ts reads it back out of a sent message, and sendToChat sends it.
// - formatMessage: a chat block is the excerpt lines only; document blocks are unchanged; the order given is kept.
// - quoteOf({ file: "chat", text, sections: [], before: [] }) = { file: "chat", section: "", text } (same text rules).
// - splitQuotes: a leading `>` block whose first line is not a goal.md/plan.md header is a chat quote. A block ends at a
//   blank line or the end of the message. A header with no excerpt line under it is a chat quote too.
// - Documented limit: a chat excerpt of 2 or more lines whose first line reads like a header (`plan.md · …`) is sent as
//   it is (no escape) and reads back as a document quote.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addQuote, preview, quoteOf } from "../lib/citation";
import { splitQuotes } from "../lib/chat-view";
import { formatMessage, sendToChat } from "../lib/chats";
import { setRunner } from "../lib/sources/herdr";

type Quote = { file: string; section: string; text: string };

const chat = (text: string): Quote => ({ file: "chat", section: "", text });
const CHAT = chat("Retry the failed sends through SendHub first.");
const CHAT_LINES = chat("Step 1: retry through SendHub.\n  then Herald\n\nKeep MailRelay as the last resort.");
const PLAN: Quote = { file: "plan.md", section: "T3 · Contracts", text: "Quote: sent text = file, section, excerpt." };
const GOAL: Quote = { file: "goal.md", section: "", text: "RF6 Quote the plan.\n\nKeep the section." };

describe("formatMessage: a chat quote", () => {
  it("AC8: a chat quote has no header line: only the excerpt, a blank line, then the message", () => {
    expect(formatMessage("Why this order?", [CHAT])).toBe("> Retry the failed sends through SendHub first.\n\nWhy this order?");
  });

  it("AC8: every excerpt line is prefixed with `> `; the excerpt is trimmed and its inner blank lines stay as `>`", () => {
    expect(formatMessage("ok", [chat("\n\n  First line.\n  indented line\n\nLast line.  \n\n")])).toBe(
      "> First line.\n>   indented line\n>\n> Last line.\n\nok",
    );
  });

  it("AC8: the section of a chat quote is ignored", () => {
    for (const section of ["T3 · Contracts", "Obstacles\nRead the screen", "  "])
      expect(formatMessage("ok", [{ file: "chat", section, text: "x" }]), section).toBe("> x\n\nok");
  });

  it("AC9: a message of chat quotes only ends with the last quote, blocks one blank line apart", () => {
    expect(formatMessage("  ", [CHAT, chat("Then Herald.")])).toBe("> Retry the failed sends through SendHub first.\n\n> Then Herald.");
  });

  it("AC9: a document quote and a chat quote keep the order given, the text last", () => {
    expect(formatMessage("Both?", [PLAN, CHAT])).toBe(
      ["> plan.md · T3 · Contracts", `> ${PLAN.text}`, "", `> ${CHAT.text}`, "", "Both?"].join("\n"),
    );
    expect(formatMessage("Both?", [CHAT, PLAN])).toBe(
      [`> ${CHAT.text}`, "", "> plan.md · T3 · Contracts", `> ${PLAN.text}`, "", "Both?"].join("\n"),
    );
  });

  it("AC8: any file other than goal.md, plan.md or chat still throws", () => {
    for (const file of ["Chat", "chat ", " chat", "chat.md", "chats", "state.md", ""])
      expect(() => formatMessage("x", [{ file, section: "", text: "x" }]), file).toThrow();
  });

  it("AC8 (documented limit): a chat excerpt whose first line reads like a header is sent as it is, with no escape", () => {
    expect(formatMessage("ok", [chat("plan.md · T3\nretry")])).toBe("> plan.md · T3\n> retry\n\nok");
  });
});

describe("quoteOf: a chat selection", () => {
  it("AC8: a selection in a chat message gives file `chat`, an empty section and the excerpt", () => {
    expect(quoteOf({ file: "chat", text: "Retry the failed sends through SendHub first.", sections: [], before: [] })).toEqual(CHAT);
  });

  it("AC8: `sections` and `before` are ignored for a chat quote", () => {
    const sections = [{ slug: "t3-contracts", title: "T3 · Contracts" }];
    expect(quoteOf({ file: "chat", text: "x", sections, before: ["t3-contracts"] })).toEqual(chat("x"));
  });

  it("AC8: the same text rules: trim, runs of 3 or more line breaks become 2", () => {
    const text = (t: string) => quoteOf({ file: "chat", text: t, sections: [], before: [] })?.text;
    expect(text("\n  SendHub first, then Herald.\t \n")).toBe("SendHub first, then Herald.");
    expect(text("a\n\n\n\nb\n\nc\nd")).toBe("a\n\nb\n\nc\nd");
  });

  it("AC8: an empty or whitespace-only chat selection gives null", () => {
    for (const t of ["", " ", "\n\t \n"]) expect(quoteOf({ file: "chat", text: t, sections: [], before: [] })).toBeNull();
  });

  it("AC8: a chat text over 2000 characters is cut at the last word boundary, with `…`", () => {
    const out = quoteOf({ file: "chat", text: "abcd ".repeat(500).trimEnd(), sections: [], before: [] })!.text;
    expect(out).toBe("abcd ".repeat(400).trimEnd() + "…");
    const exact = "x".repeat(1000) + " " + "y".repeat(999);
    expect(quoteOf({ file: "chat", text: exact, sections: [], before: [] })?.text).toBe(exact);
  });

  it("AC8: only the exact `chat` is a chat file", () => {
    for (const file of ["Chat", "chat ", "chat.md", "chats"]) expect(quoteOf({ file, text: "x", sections: [], before: [] }), file).toBeNull();
  });
});

// addQuote compares file, section and text, and preview reads only the text: chat quotes need no change there.
describe("addQuote and preview: chat quotes", () => {
  it("AC9: the same chat text is not added twice; another text is", () => {
    expect(addQuote([CHAT], chat(CHAT.text))).toEqual([CHAT]);
    expect(addQuote([CHAT], chat("Then Herald."))).toEqual([CHAT, chat("Then Herald.")]);
  });

  it("AC9: a chat quote and a document quote of the same text are both kept, in order", () => {
    const doc = { ...PLAN, text: CHAT.text };
    expect(addQuote(addQuote([], doc), CHAT)).toEqual([doc, CHAT]);
  });

  it("AC9: chat quotes count in the limit of 10", () => {
    const ten = [PLAN, ...Array.from({ length: 9 }, (_, i) => chat(`excerpt ${i}`))];
    expect(addQuote(ten, chat("one more"))).toEqual(ten);
  });

  it("AC9: preview is unchanged for a chat quote: the text on one line", () => {
    expect(preview(CHAT_LINES)).toBe("Step 1: retry through SendHub. then Herald Keep MailRelay as the last resort.");
  });
});

describe("splitQuotes: chat quotes read back", () => {
  it("AC8: a leading `>` block with no header is a chat quote", () => {
    expect(splitQuotes("> Retry the failed sends through SendHub first.\n\nWhy this order?")).toEqual({ quotes: [CHAT], text: "Why this order?" });
  });

  it("AC9: two leading chat blocks are two quotes", () => {
    expect(splitQuotes("> a\n\n> b\n>\n> c\n\nWhy?")).toEqual({ quotes: [chat("a"), chat("b\n\nc")], text: "Why?" });
  });

  it("AC9: a document block is a document quote as today, a block after it with no header a chat quote", () => {
    expect(splitQuotes("> plan.md · T3\n> x\n\n> y\n\nok")).toEqual({
      quotes: [{ file: "plan.md", section: "T3", text: "x" }, chat("y")],
      text: "ok",
    });
    expect(splitQuotes("> goal.md\n> x\n\n> y")).toEqual({ quotes: [{ file: "goal.md", section: "", text: "x" }, chat("y")], text: "" });
  });

  it("AC9: only leading blocks are quotes: a `>` line after the first text paragraph is text", () => {
    expect(splitQuotes("Why?\n\n> not a quote")).toEqual({ quotes: [], text: "Why?\n\n> not a quote" });
    expect(splitQuotes(formatMessage("See:\n\n> a typed blockquote\n\nok?", [CHAT]))).toEqual({
      quotes: [CHAT],
      text: "See:\n\n> a typed blockquote\n\nok?",
    });
  });

  it("AC9: round trip: splitQuotes(formatMessage(text, quotes)) gives back the quotes and the text", () => {
    const lists: Quote[][] = [
      [CHAT],
      [CHAT_LINES],
      [PLAN, CHAT],
      [CHAT, GOAL],
      [CHAT, CHAT_LINES, PLAN, GOAL],
      [chat("> a nested line\nplain")],
      [chat("goal.md")], // a one-line excerpt that reads like a header: no excerpt line under it, so a chat quote
      [chat("plan.md · T3 · Contracts"), PLAN],
    ];
    const texts = ["", "Why this order?", "Line one.\n\n\nLine three.", "a > b\n\n> typed"];
    for (const quotes of lists)
      for (const text of texts) expect(splitQuotes(formatMessage(text, quotes)), JSON.stringify({ quotes, text })).toEqual({ quotes, text });
  });

  it("AC9 (documented limit): a chat excerpt of 2+ lines whose first line reads like a header reads back as a document quote", () => {
    expect(splitQuotes(formatMessage("ok", [chat("plan.md · T3\nretry")]))).toEqual({
      quotes: [{ file: "plan.md", section: "T3", text: "retry" }],
      text: "ok",
    });
  });
});

describe("sendToChat: chat quotes", () => {
  const LOCAL = { host: "127.0.0.1:4400" };
  let calls: string[][] = [];
  const sends = () => calls.filter((a) => a[0] === "send");

  beforeEach(() => {
    vi.stubEnv("JIDOKA_HC", "");
    calls = [];
    setRunner(async (cmd, args) => {
      if (cmd !== "hc") throw new Error(`unexpected command: ${cmd}`);
      calls.push(args);
      if (args[0] === "ls") return JSON.stringify({ terminals: [{ address: "t148", agent: "claude-code", state: "live", status: "idle" }] });
      if (args[0] === "send") return "";
      throw new Error(`unexpected hc ${args[0]}`);
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("AC8: a chat quote is accepted and goes in the one `hc send -- <address> <message>`", async () => {
    expect(await sendToChat({ id: "t148", text: "Why this order?", quotes: [CHAT], headers: LOCAL })).toEqual({ ok: true });
    expect(sends()).toEqual([["send", "--", "t148", formatMessage("Why this order?", [CHAT])]]);
  });

  it("AC9: a document quote and a chat quote go in one send, in the order given", async () => {
    expect(await sendToChat({ id: "t148", text: "Both?", quotes: [CHAT, PLAN], headers: LOCAL })).toEqual({ ok: true });
    expect(sends()).toEqual([["send", "--", "t148", formatMessage("Both?", [CHAT, PLAN])]]);
  });

  it("AC9: a message of chat quotes only is sent", async () => {
    expect(await sendToChat({ id: "t148", text: " ", quotes: [CHAT], headers: LOCAL })).toEqual({ ok: true });
    expect(sends()).toEqual([["send", "--", "t148", `> ${CHAT.text}`]]);
  });

  it("AC9: 10 chat quotes are allowed; 11 are too_long, before any hc call", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => chat(`excerpt ${i}`));
    expect(await sendToChat({ id: "t148", text: "hi", quotes: ten, headers: LOCAL })).toEqual({ ok: true });
    expect(sends()).toHaveLength(1);
    calls = [];
    expect(await sendToChat({ id: "t148", text: "hi", quotes: [...ten, chat("one more")], headers: LOCAL })).toEqual({ error: "too_long" });
    expect(calls).toEqual([]);
  });

  it("AC9: a chat quote that makes the message longer than 8000 characters is too_long, before any hc call", async () => {
    expect(await sendToChat({ id: "t148", text: "hi", quotes: [chat("y".repeat(8000))], headers: LOCAL })).toEqual({ error: "too_long" });
    expect(calls).toEqual([]);
  });

  it("AC8: a quote of a file other than goal.md, plan.md or chat is still bad_quote, before any hc call", async () => {
    for (const file of ["Chat", "chat.md", "state.md"]) {
      calls = [];
      expect(await sendToChat({ id: "t148", text: "hi", quotes: [{ file, section: "", text: "x" }], headers: LOCAL }), file).toEqual({ error: "bad_quote" });
      expect(calls, file).toEqual([]);
    }
  });
});
