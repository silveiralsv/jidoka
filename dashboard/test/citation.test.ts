// JIDOKA-ENXUTO P10 · lib/citation.ts: the pure part of the citation of goal.md / plan.md. The browser reads the
// selection, the file of its `article[data-doc]` and the heading slugs at or before the selection start (document
// order), and calls these functions; the quotes then go to sendChatMessage (lib/chats.ts formats them).
// - quoteOf({ file, text, sections, before }): Quote | null
// - addQuote(list, q), removeQuote(list, index): new lists, never mutated; at most 10 quotes, no exact duplicate
// - preview(q, max = 140): one line of the quote's text for the composer chip and the popover
// The module is loaded per test, so each test fails on its own until lib/citation.ts exists.
import { describe, expect, it } from "vitest";
import { sectionsOf } from "../lib/markdown";

const citation = () => import("../lib/citation");

type Quote = { file: string; section: string; text: string };

const PLAN = [
  "# Plan · ACM-398",
  "",
  "## A · Summary",
  "",
  "Retry the failed sends of mail-service.",
  "",
  "## C · Technical plan",
  "",
  "### T3 · Contracts",
  "",
  "- **Quote:** sent text = `> <file> · <section>`.",
  "- **Retry:** SendHub first, then Herald.",
  "",
  "### T4 · Tests",
  "",
  "One test file per module.",
].join("\n");
const SECTIONS = sectionsOf(PLAN).map(({ slug, title }) => ({ slug, title }));

describe("quoteOf: the quote of a selection", () => {
  it("AC8: a selection in plan.md under T3 gives the file, the section title and the excerpt", async () => {
    const { quoteOf } = await citation();
    const q = quoteOf({
      file: "plan.md",
      text: "- **Retry:** SendHub first, then Herald.",
      sections: SECTIONS,
      before: ["plan-acm-398", "c-technical-plan", "t3-contracts"],
    });
    expect(q).toEqual({ file: "plan.md", section: "T3 · Contracts", text: "- **Retry:** SendHub first, then Herald." });
  });

  it("AC8: goal.md is a quotable file too", async () => {
    const { quoteOf } = await citation();
    const sections = [{ slug: "01-requirements", title: "01 Requirements" }];
    expect(quoteOf({ file: "goal.md", text: "RF6 Quote", sections, before: ["01-requirements"] })).toEqual({
      file: "goal.md",
      section: "01 Requirements",
      text: "RF6 Quote",
    });
  });

  it("AC8: the section is the title of the LAST slug of `before` that is a known section", async () => {
    const { quoteOf } = await citation();
    // An unknown slug after the last known one is skipped (an anchor that is not a heading of this document).
    const q = quoteOf({ file: "plan.md", text: "One test file", sections: SECTIONS, before: ["a-summary", "t4-tests", "not-a-heading"] });
    expect(q?.section).toBe("T4 · Tests");
  });

  it("AC8: the order of `sections` does not matter, only the order of `before`", async () => {
    const { quoteOf } = await citation();
    const q = quoteOf({ file: "plan.md", text: "x", sections: [...SECTIONS].reverse(), before: ["t3-contracts", "a-summary"] });
    expect(q?.section).toBe("A · Summary");
  });

  it("AC8: no heading before the selection gives an empty section", async () => {
    const { quoteOf } = await citation();
    expect(quoteOf({ file: "plan.md", text: "Preamble", sections: SECTIONS, before: [] })?.section).toBe("");
  });

  it("AC8: only unknown slugs before the selection give an empty section", async () => {
    const { quoteOf } = await citation();
    expect(quoteOf({ file: "plan.md", text: "Preamble", sections: SECTIONS, before: ["other-doc-heading"] })?.section).toBe("");
  });

  it("AC8: the text is trimmed", async () => {
    const { quoteOf } = await citation();
    expect(quoteOf({ file: "plan.md", text: "\n  SendHub first, then Herald.\t \n", sections: SECTIONS, before: [] })?.text).toBe(
      "SendHub first, then Herald.",
    );
  });

  it("AC8: inner runs of 3 or more line breaks become 2; 1 and 2 stay", async () => {
    const { quoteOf } = await citation();
    const text = (t: string) => quoteOf({ file: "plan.md", text: t, sections: SECTIONS, before: [] })?.text;
    expect(text("a\n\n\nb")).toBe("a\n\nb");
    expect(text("a\n\n\n\n\n\nb\n\n\n\nc")).toBe("a\n\nb\n\nc");
    expect(text("a\n\nb")).toBe("a\n\nb");
    expect(text("a\nb")).toBe("a\nb");
  });

  it("AC8: an empty or whitespace-only selection gives null", async () => {
    const { quoteOf } = await citation();
    for (const t of ["", " ", "\n\n\t  \n"]) expect(quoteOf({ file: "plan.md", text: t, sections: SECTIONS, before: ["t3-contracts"] })).toBeNull();
  });

  it("AC8: a file other than goal.md or plan.md gives null", async () => {
    const { quoteOf } = await citation();
    for (const file of ["state.md", "Plan.md", "plan.md ", "/Users/dev/claude-workflows/ACM-398/plan.md", ""])
      expect(quoteOf({ file, text: "Retry", sections: SECTIONS, before: [] })).toBeNull();
  });

  it("AC8: a text of exactly 2000 characters is kept whole", async () => {
    const { quoteOf } = await citation();
    const t = "x".repeat(1000) + " " + "y".repeat(999);
    expect(t).toHaveLength(2000);
    expect(quoteOf({ file: "plan.md", text: t, sections: SECTIONS, before: [] })?.text).toBe(t);
  });

  it("AC8: a text over 2000 characters is cut at the last word boundary, with `…`, 2000 characters at most", async () => {
    const { quoteOf } = await citation();
    const t = "abcd ".repeat(500).trimEnd(); // 2499 characters, words of 4
    const out = quoteOf({ file: "plan.md", text: t, sections: SECTIONS, before: [] })!.text;
    // 400 words = 1999 characters, plus `…` = 2000; 401 words would not fit.
    expect(out).toBe("abcd ".repeat(400).trimEnd() + "…");
    expect(out.length).toBeLessThanOrEqual(2000);
  });

  it("AC8: the cut never leaves a space before the `…` and never splits a word", async () => {
    const { quoteOf } = await citation();
    const t = "retry " + "SendHub ".repeat(300) + "Herald"; // 2412 characters
    const out = quoteOf({ file: "plan.md", text: t, sections: SECTIONS, before: [] })!.text;
    expect(out.endsWith("…")).toBe(true);
    const kept = out.slice(0, -1);
    expect(kept).toBe(kept.trimEnd());
    expect(t.startsWith(kept)).toBe(true);
    expect(/\s/.test(t[kept.length])).toBe(true); // the next character of the original is a space: a word boundary
    expect(out.length).toBeLessThanOrEqual(2000);
  });

  it("AC8: one word longer than the limit (no boundary to cut at) is cut hard, 2000 characters with the `…`", async () => {
    const { quoteOf } = await citation();
    const out = quoteOf({ file: "plan.md", text: "x".repeat(2500), sections: SECTIONS, before: [] })!.text;
    expect(out).toBe("x".repeat(1999) + "…");
  });

  it("AC8: the limit is checked after the trim and the line-break collapse", async () => {
    const { quoteOf } = await citation();
    const [a, b] = ["a".repeat(998), "b".repeat(998)];
    const t = `   \n${a}${"\n".repeat(8)}${b}\n   `; // 2012 characters before the cleanup, 1998 after
    expect(t.length).toBeGreaterThan(2000);
    expect(quoteOf({ file: "plan.md", text: t, sections: SECTIONS, before: [] })?.text).toBe(`${a}\n\n${b}`);
  });
});

describe("addQuote and removeQuote: the quotes of the composer", () => {
  const q = (i: number, o: Partial<Quote> = {}): Quote => ({ file: "plan.md", section: "T3 · Contracts", text: `excerpt ${i}`, ...o });

  it("AC9: two quotes taken to the composer are both kept, in order", async () => {
    const { addQuote } = await citation();
    expect(addQuote(addQuote([], q(1)), q(2, { file: "goal.md", section: "01 Requirements" }))).toEqual([
      q(1),
      q(2, { file: "goal.md", section: "01 Requirements" }),
    ]);
  });

  it("AC9: addQuote never mutates the list it gets", async () => {
    const { addQuote } = await citation();
    const list = Object.freeze([q(1)]) as Quote[];
    const out = addQuote(list, q(2));
    expect(out).not.toBe(list);
    expect(list).toEqual([q(1)]);
    expect(out).toEqual([q(1), q(2)]);
  });

  it("AC9: an exact duplicate (same file, section and text) is not added again", async () => {
    const { addQuote } = await citation();
    expect(addQuote([q(1), q(2)], q(1))).toEqual([q(1), q(2)]);
  });

  it("AC9: the same text under another section or another file is not a duplicate", async () => {
    const { addQuote } = await citation();
    const other = [q(1, { section: "T4 · Tests" }), q(1, { file: "goal.md" })];
    expect(other.reduce((l, x) => addQuote(l, x), [q(1)])).toEqual([q(1), ...other]);
  });

  it("AC9: at most 10 quotes: the 11th is not added", async () => {
    const { addQuote } = await citation();
    const ten = Array.from({ length: 10 }, (_, i) => q(i));
    expect(addQuote(ten, q(10))).toEqual(ten);
    expect(Array.from({ length: 12 }, (_, i) => q(i)).reduce((l, x) => addQuote(l, x), [] as Quote[])).toHaveLength(10);
  });

  it("AC9: removeQuote removes the quote at the index, without mutating the list", async () => {
    const { removeQuote } = await citation();
    const list = Object.freeze([q(0), q(1), q(2)]) as Quote[];
    expect(removeQuote(list, 1)).toEqual([q(0), q(2)]);
    expect(removeQuote(list, 0)).toEqual([q(1), q(2)]);
    expect(removeQuote(list, 2)).toEqual([q(0), q(1)]);
    expect(list).toEqual([q(0), q(1), q(2)]);
  });

  it("AC9: removeQuote with an index outside the list (negative included) changes nothing", async () => {
    const { removeQuote } = await citation();
    const list = [q(0), q(1)];
    for (const i of [-1, 2, 99, 0.5, Number.NaN]) expect(removeQuote(list, i)).toEqual([q(0), q(1)]);
  });
});

describe("preview: one line of a quote", () => {
  const q = (text: string): Quote => ({ file: "plan.md", section: "T3 · Contracts", text });

  it("AC9: a short quote is its text on one line, whitespace runs as one space", async () => {
    const { preview } = await citation();
    expect(preview(q("- **Retry:**\n\n  SendHub first,\tthen   Herald."))).toBe("- **Retry:** SendHub first, then Herald.");
  });

  it("AC9: the preview is of the text only, without the file or the section", async () => {
    const { preview } = await citation();
    expect(preview(q("Retry"))).toBe("Retry");
  });

  it("AC9: a text longer than 140 characters is cut with `…`, 140 characters at most", async () => {
    const { preview } = await citation();
    const text = "SendHub then Herald ".repeat(20).trim();
    const out = preview(q(text));
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(140);
    expect(text.startsWith(out.slice(0, -1))).toBe(true);
    expect(out).not.toMatch(/\n/);
  });

  it("AC9: a text of exactly `max` characters is not cut", async () => {
    const { preview } = await citation();
    expect(preview(q("x".repeat(140)))).toBe("x".repeat(140));
    expect(preview(q("x".repeat(20)), 20)).toBe("x".repeat(20));
  });

  it("AC9: `max` sets the length", async () => {
    const { preview } = await citation();
    const out = preview(q("Retry the failed sends through SendHub, then Herald"), 20);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(20);
    expect("Retry the failed sends through SendHub, then Herald".startsWith(out.slice(0, -1))).toBe(true);
  });
});
