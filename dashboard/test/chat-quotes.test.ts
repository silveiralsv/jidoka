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

  it("AC11: a message without quotes, or a quote of another file, is all text", () => {
    for (const m of ["Retry through SendHub.", "> state.md · Log\n> ok\n\nWhy?", "> plan.md · T3\nnot a quote line"])
      expect(splitQuotes(m)).toEqual({ quotes: [], text: m });
  });
});
