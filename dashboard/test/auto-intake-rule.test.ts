// SHORTCUT · the pure rule of the Settings form's auto-intake switch, in a module a client component can import
// (contract fixed: lib/auto-intake.ts `canAutoIntake(a)`, no Node built-in, no server module).
// Auto intake can be switched on when the account has a Linear OR a Shortcut token, and a repo of its own settings
// (`saved`). Turning it off is always allowed: that stays in the form.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const rule = async () => (await import("../lib/auto-intake")).canAutoIntake;
const status = (set: boolean) => ({ set, last4: set ? "WXYZ" : null, workspace: set ? "Acme" : null, problem: null });
const account = (linear: boolean, shortcut: boolean, saved: string[] = ["/Users/dev/www/app-alfa"]) => ({ linear: status(linear), shortcut: status(shortcut), saved });

describe("canAutoIntake", () => {
  for (const [linear, shortcut, ok] of [
    [true, false, true],
    [false, true, true],
    [true, true, true],
    [false, false, false],
  ] as const)
    it(`Linear ${linear ? "set" : "not set"}, Shortcut ${shortcut ? "set" : "not set"}, a repo: ${ok}`, async () => {
      expect((await rule())(account(linear, shortcut) as never)).toBe(ok);
    });

  it("no repo of its own settings: false, whatever the tokens", async () => {
    const can = await rule();
    for (const [l, s] of [
      [true, false],
      [false, true],
      [true, true],
    ] as const)
      expect(can(account(l, s, []) as never)).toBe(false);
  });

  it("a token with a problem is not set, so it does not count", async () => {
    const a = { linear: { set: false, last4: null, workspace: null, problem: "permissions" }, shortcut: { set: false, last4: null, workspace: null, problem: "broken" }, saved: ["/Users/dev/www/app-alfa"] };
    expect((await rule())(a as never)).toBe(false);
  });
});

describe("where the rule lives", () => {
  const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("lib/auto-intake.ts imports no Node built-in and no server module, so the client form can use it", () => {
    const s = src("../lib/auto-intake.ts");
    expect(s).not.toMatch(/from\s+["']node:/);
    expect(s).not.toMatch(/from\s+["']\.\/(secrets|client-settings|accounts|paths)["']/);
  });

  it("the Settings form's auto-intake switch uses canAutoIntake instead of the Linear-only check", () => {
    const s = src("../components/client-settings-form.tsx");
    expect(s).toMatch(/from\s+["']@\/lib\/auto-intake["']/);
    expect(s).toMatch(/canAutoIntake\(/);
    expect(s).not.toMatch(/!a\.linear\.set\s*\|\|/);
  });
});
