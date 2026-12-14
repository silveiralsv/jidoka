// JIDOKA-FLUXO F4 · safety net: the rules RF5 and RF6 already hold; these pin them where no test did.
// - RF5 / AC3: the Planner agent file and the auto-intake skill say that a plan runs on its own only with BOTH
//   `Auto-intake: on` in the brief and a score of 8 or more; with `Auto-intake: off`, or no such line, every plan goes
//   to `waiting_approval`, whatever its score. Text checks on the rule's key words (whitespace and bold folded).
// - RF5: the scheduler's watch is the only place that writes `Auto-intake: on`, and only for accounts with auto intake
//   on (covered in runner-intake.test.ts AC21 and runner-prompts.test.ts / intake.test.ts AC20).
// - RF6: the Lead's brief runs /orchestrated-development (covered word for word in runner-apply.test.ts).
// - RF7: `Post-PR skill:` only when the repo has one (runner-prompts.test.ts / runner-apply.test.ts AC22); the Lead
//   stays open until the merge (runner-decide.test.ts AC18, runner-decide-parent.test.ts AC4).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { leadPrompt, plannerPrompt } from "../runner/prompts";

// The file with every run of whitespace as one space and the bold markers dropped.
const text = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8").replace(/\*\*/g, "").replace(/\s+/g, " ");
const PLANNER = text("../../agents/opus-high-planner.md");
const SKILL = text("../../skills/auto-intake/SKILL.md");

describe("RF5 / AC3: auto needs Auto-intake on AND a score of 8 or more", () => {
  it("AC3: the Planner reads a brief without the Auto-intake line as off", () => {
    expect(PLANNER).toContain("`Auto-intake: on` or `Auto-intake: off`. No such line means `off`");
  });

  it("AC3: the Planner's Auto case needs `Auto-intake: on` and a score of 8 or more", () => {
    expect(PLANNER).toMatch(/Auto: the brief has `Auto-intake: on`, score 8 or more, and no criterion at 0/);
  });

  it("AC3: the Planner sends every plan with Auto-intake off, or without the line, to waiting_approval, whatever its score", () => {
    expect(PLANNER).toMatch(/With `Auto-intake: off`, or without the line, every plan comes here, whatever its score\. Set `waiting_approval`/);
  });

  it("AC3: the Planner scores every plan, whatever the Auto-intake line says (the score alone never runs it)", () => {
    expect(PLANNER).toContain("Score the plan with \"Score\" in `auto-intake`, whatever the `Auto-intake` line says");
  });

  it("AC3: the skill's Auto is `Auto-intake: on` in the brief and a score of 8 or more; every other plan waits for the user", () => {
    expect(SKILL).toMatch(/Auto means `Auto-intake: on` in the Planner's brief, a score of 8 or more, and no criterion at 0/);
    expect(SKILL).toContain("Every other plan waits for the user.");
  });

  it("AC3: the skill's veto window runs only for an auto plan", () => {
    expect(SKILL).toMatch(/## Veto window For an auto plan only\./);
  });

  it("AC3: plannerPrompt writes `Auto-intake: on` only for autoIntake true; false gives off", () => {
    const base = { ticket: "ACM-7120", stateFile: "/Users/dev/claude-workflows/ACM-7120/state.md", title: "Export", url: null, type: null, repo: "/Users/dev/www/app-alfa", worktree: null, request: "Export" };
    const fields = (autoIntake: boolean) => plannerPrompt({ ...base, autoIntake }).split("\nRequest:\n")[0].split("\n");
    expect(fields(true).filter((l) => l.startsWith("Auto-intake:"))).toEqual(["Auto-intake: on"]);
    expect(fields(false).filter((l) => l.startsWith("Auto-intake:"))).toEqual(["Auto-intake: off"]);
  });
});

describe("RF6 / RF7: the Lead's brief", () => {
  const o = {
    ticket: "ACM-9801",
    stateFile: "/Users/dev/claude-workflows/ACM-9801/state.md",
    plan: "/Users/dev/claude-workflows/ACM-9800/plan.md",
    title: "Quotes: carrier line component",
    url: null,
    type: null,
    repo: "/Users/dev/www/app-alfa",
    worktree: "/Users/dev/www/app-alfa-acm-9801",
  };

  it("RF6: every Lead runs /orchestrated-development", () => {
    for (const postPrSkill of [undefined, null, "pr-babysit"]) expect(leadPrompt({ ...o, postPrSkill }).split("\n")).toContain(
      "Run /orchestrated-development. Report only through the state file (status and Log); send no message to another session.",
    );
  });

  it("RF7: `Post-PR skill: /<skill>` only when the repo has one", () => {
    expect(leadPrompt({ ...o, postPrSkill: "pr-babysit" }).split("\n").filter((l) => l.startsWith("Post-PR skill:"))).toEqual(["Post-PR skill: /pr-babysit"]);
    for (const postPrSkill of [undefined, null, ""]) expect(leadPrompt({ ...o, postPrSkill })).not.toMatch(/Post-PR skill/);
    expect(leadPrompt(o)).not.toMatch(/Base branch/);
    expect(leadPrompt({ ...o, stack: { ticket: "ACM-1", branch: "alex/acm-1", pr: "https://github.com/acme-io/app-alfa/pull/7" } }).split("\n")).toContain("Base branch: alex/acm-1");
  });
});
