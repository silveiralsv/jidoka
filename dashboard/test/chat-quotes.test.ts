// splitQuotes in lib/chat-view.ts: the chat screens show the quotes of a sent user message as chips. It reads back
// exactly what formatMessage (lib/chats.ts) writes.
import { describe, expect, it } from "vitest";
import { splitQuotes } from "../lib/chat-view";
import { formatMessage } from "../lib/chats";

const PLAN = { file: "plan.md", section: "T3 · Contracts", text: "SendHub first, then Herald." };
const GOAL = { file: "goal.md", section: "", text: "RF6 Quote the plan.\n\nKeep the section." };

describe("splitQuotes: the quotes of a sent message", () => {
  it("AC9: reads back the quotes and the text formatMessage wrote", () => {
    expect(splitQuotes(formatMessage("Please confirm.\n\n\nThanks.", [PLAN, GOAL]))).toEqual({
      quotes: [PLAN, GOAL],
      text: "Please confirm.\n\n\nThanks.",
    });
  });

  it("AC9: a message with quotes only has an empty text", () => {
    expect(splitQuotes(formatMessage("", [PLAN]))).toEqual({ quotes: [PLAN], text: "" });
  });

  it("AC11: a message without quotes, or a `>` run that a text line follows without a blank line, is all text", () => {
    for (const m of ["Retry through SendHub.", "> plan.md · T3\nnot a quote line"]) expect(splitQuotes(m)).toEqual({ quotes: [], text: m });
  });

  // Changed on purpose (CHAT-QUOTE): a leading `>` block whose first line is not a goal.md/plan.md header is now a
  // chat quote. Before, this message was all text.
  it("AC8: a leading block that names another file is a chat quote, not text", () => {
    expect(splitQuotes("> state.md · Log\n> ok\n\nWhy?")).toEqual({
      quotes: [{ file: "chat", section: "", text: "state.md · Log\nok" }],
      text: "Why?",
    });
  });

  it("AC9: an excerpt line that starts with `>` reads back as it was", () => {
    const q = { file: "plan.md", section: "T3 · Contracts", text: "> nested quote\nplain line" };
    expect(splitQuotes(formatMessage("ok", [q]))).toEqual({ quotes: [q], text: "ok" });
  });

  it("AC9: a blockquote the user typed after the first paragraph stays in the text", () => {
    expect(splitQuotes(formatMessage("Look at this:\n\n> a typed blockquote", [PLAN]))).toEqual({
      quotes: [PLAN],
      text: "Look at this:\n\n> a typed blockquote",
    });
  });
});

describe("a note per quote", () => {
  const A = { file: "plan.md", section: "1. The problem", text: "Not reproduced.", note: "Was it a blip on their side?" };
  const B = { file: "plan.md", section: "5. Decisions", text: "D1: A or B.", note: "Is there a pattern in other carriers?" };

  it("formatMessage puts each note under its quote, and splitQuotes reads them back", () => {
    const sent = formatMessage("Thanks.", [A, B]);
    expect(sent).toBe(
      "> plan.md · 1. The problem\n> Not reproduced.\n\nWas it a blip on their side?\n\n> plan.md · 5. Decisions\n> D1: A or B.\n\nIs there a pattern in other carriers?\n\nThanks.",
    );
    const { note: _n, ...last } = B;
    expect(splitQuotes(sent)).toEqual({ quotes: [A, last], text: "Is there a pattern in other carriers?\n\nThanks." });
  });

  it("reads a message that Claude Code wrapped as pasted content", () => {
    const { note: _n, ...q } = A;
    expect(splitQuotes(`\n\n<pasted_content id="e795">\n${formatMessage("ok", [q])}\n</pasted_content id="e795">\n`)).toEqual({ quotes: [q], text: "ok" });
  });
});
