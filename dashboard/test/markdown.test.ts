// JIDOKA-ENXUTO P5 · lib/markdown.ts (new): what the Work order page needs to show goal.md and plan.md.
// - `sectionsOf(markdown): { level, title, slug }[]`: the ATX headings in order (`#` to `######` and a space),
//   not the `#` lines inside fenced code (``` or ~~~). slug: lowercase, accents removed, each run of other characters
//   to one `-`, no `-` at the ends; a repeated slug gets -2, -3. AC7 is proven in the browser against this list.
// - `obsidianToMarkdown(markdown)`: `[[target|label]]` and `[[target\|label]]` become the label, `[[target]]` the
//   target; `> [!type] Title` becomes `> **Title**` (body lines kept); a block id at a line end (` ^rf1`) is removed.
//   Fenced code is not changed.
// The module is loaded per test, so each test fails on its own until it exists.
import { describe, expect, it } from "vitest";

type Section = { level: number; title: string; slug: string };
const md = async () =>
  (await import("../lib/markdown" as string)) as {
    sectionsOf: (markdown: string) => Section[];
    obsidianToMarkdown: (markdown: string) => string;
  };
const sections = async (text: string) => (await md()).sectionsOf(text).map((s) => [s.level, s.title, s.slug]);
const plain = async (text: string) => (await md()).obsidianToMarkdown(text);

describe("AC7: sectionsOf, the sections the page must show", () => {
  it("AC7: every heading in order, with its level, title and slug", async () => {
    const doc = [
      "# Plan · Catalog: show the status",
      "",
      "intro #not-a-heading",
      "## A · Summary for you",
      "### 6. Finish line",
      "#tag is not a heading",
      "## 02 Critérios de aceite",
      "###### Six",
    ].join("\n");
    expect(await sections(doc)).toEqual([
      [1, "Plan · Catalog: show the status", "plan-catalog-show-the-status"],
      [2, "A · Summary for you", "a-summary-for-you"],
      [3, "6. Finish line", "6-finish-line"],
      [2, "02 Critérios de aceite", "02-criterios-de-aceite"],
      [6, "Six", "six"],
    ]);
  });

  it("AC7: `#` lines inside fenced code are not sections", async () => {
    const doc = ["## Before", "```bash", "# a shell comment", "## not a heading", "```", "~~~", "# not a heading either", "~~~", "## After"].join("\n");
    expect(await sections(doc)).toEqual([
      [2, "Before", "before"],
      [2, "After", "after"],
    ]);
  });

  it("AC7: accents removed, other characters to one dash, no dash at the ends", async () => {
    expect(await sections("## Ação & Reação!\n## «Já» — é isso?")).toEqual([
      [2, "Ação & Reação!", "acao-reacao"],
      [2, "«Já» — é isso?", "ja-e-isso"],
    ]);
  });

  it("AC7: a repeated title gets a unique slug: -2, -3", async () => {
    expect(await sections("## Notas\n#### Notas\n## Notas")).toEqual([
      [2, "Notas", "notas"],
      [4, "Notas", "notas-2"],
      [2, "Notas", "notas-3"],
    ]);
  });

  it("AC7: a document without headings has no sections", async () => {
    expect(await sections("")).toEqual([]);
    expect(await sections("just text\n\n- a list")).toEqual([]);
  });
});

describe("AC7: obsidianToMarkdown, the Obsidian forms of the goal and plan templates", () => {
  it("AC7: a wiki link with a label becomes the label, with | or \\| (inside a table)", async () => {
    expect(await plain("| AC1 | [[goal#^rf1\\|RF1]] | the line shows |")).toBe("| AC1 | RF1 | the line shows |");
    expect(await plain("see [[goal#02 Critérios de aceite|AC1]] and [[#^rf2\\|RF2]].")).toBe("see AC1 and RF2.");
  });

  it("AC7: a wiki link without a label becomes its target", async () => {
    expect(await plain('goal: "[[plan]]" and [[goal]]')).toBe('goal: "plan" and goal');
  });

  it("AC7: a callout becomes a quote with a bold title; its body lines stay", async () => {
    expect(await plain("> [!warning] Out of scope\n> the chat panel\n> the citation")).toBe("> **Out of scope**\n> the chat panel\n> the citation");
    expect(await plain("> [!note] AC1 is the main one")).toBe("> **AC1 is the main one**");
  });

  it("AC7: a block id at the end of a line is removed; a ^ elsewhere stays", async () => {
    expect(await plain("- **RF1** the quote shows the carrier line ^rf1\n- x^2 and ^rf9 inside stay")).toBe(
      "- **RF1** the quote shows the carrier line\n- x^2 and ^rf9 inside stay",
    );
  });

  it("AC7: fenced code is not changed", async () => {
    const code = ["```md", "[[plan]] and [[goal#^rf1\\|RF1]]", "> [!warning] Title", "- item ^rf1", "```"].join("\n");
    expect(await plain(`[[plan]]\n${code}\n[[goal]]`)).toBe(`plan\n${code}\ngoal`);
  });

  it("AC7: plain GFM is not changed", async () => {
    const doc = "# Title\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n> a quote\n\n[a link](https://example.com)\n";
    expect(await plain(doc)).toBe(doc);
  });
});
