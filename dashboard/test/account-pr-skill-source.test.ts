// ACCOUNT-SKILL · the "When a PR opens" setting is one per account (client), not one per repo.
// Source checks (no DOM library here), parsed with the TypeScript compiler where the shape matters:
// - components/client-settings-form.tsx: ONE select for the account. No select is rendered per repo (no component that
//   renders a <Select> sits inside a `<...>.repos.map(...)`), no `RepoSkill`, no `saveRepoSkillSetting`; exactly one
//   `saveClientSettings({ ..., onPrOpen })` call; the legacy line is `t("settings.onPrOpen.legacy", { repos })`.
// - runner/main.ts wires the scheduler's Lead to `settings.postPrSkill` (the account rule), not `settings.onPrOpen`.
// - lib/i18n en.json and pt-BR.json: `settings.onPrOpen.legacy` (with `{repos}`) in both; the hint is new text that says
//   the setting is for every repo of the client; the `settings.onPrOpen` keys are the same in both files.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const src = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const FORM = "components/client-settings-form.tsx";

function parse(rel: string) {
  return ts.createSourceFile(rel, src(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

// The tag name of a JSX element (opening or self-closing), else null.
const tagOf = (n: ts.Node): string | null => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : null);

// `<x>.repos.map(...)`, `repos.map(...)`, `account.repos.map(...)`.
const isReposMap = (n: ts.Node) =>
  ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "map" && /(^|\.)repos$/.test(n.expression.expression.getText());

describe("ACCOUNT-SKILL: the form has one select for the account, none per repo", () => {
  const file = parse(FORM);

  // The components (function declarations or const arrow functions) whose body renders a <Select>.
  function selectComponents(): Set<string> {
    const out = new Set<string>(["Select"]);
    walk(file, (n) => {
      let name: string | null = null;
      let body: ts.Node | undefined;
      if (ts.isFunctionDeclaration(n) && n.name) [name, body] = [n.name.text, n.body];
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)))
        [name, body] = [n.name.text, n.initializer.body];
      if (!name || !body) return;
      let renders = false;
      walk(body, (m) => {
        if (tagOf(m) === "Select") renders = true;
      });
      if (renders) out.add(name);
    });
    return out;
  }

  it("AC-UI-ONE: no <Select>, and no component that renders one, inside a `.repos.map(...)`", () => {
    const selects = selectComponents();
    const perRepo: string[] = [];
    walk(file, (n) => {
      if (!isReposMap(n)) return;
      walk(n, (m) => {
        const tag = tagOf(m);
        if (tag && selects.has(tag)) perRepo.push(tag);
      });
    });
    expect(perRepo).toEqual([]);
  });

  it("AC-UI-ONE: the per-repo pieces are gone: no RepoSkill, no saveRepoSkillSetting", () => {
    const ids = new Set<string>();
    walk(file, (n) => {
      if (ts.isIdentifier(n)) ids.add(n.text);
    });
    expect(ids.has("RepoSkill")).toBe(false);
    expect(ids.has("saveRepoSkillSetting")).toBe(false);
  });

  it("AC-UI-SAVE: exactly one saveClientSettings call carries onPrOpen", () => {
    let n = 0;
    walk(file, (c) => {
      if (!ts.isCallExpression(c) || c.expression.getText() !== "saveClientSettings") return;
      const arg = c.arguments[0];
      if (arg && ts.isObjectLiteralExpression(arg) && arg.properties.some((p) => p.name?.getText() === "onPrOpen")) n++;
    });
    expect(n).toBe(1);
  });

  it("AC-UI-LEGACY: the legacy line is t(\"settings.onPrOpen.legacy\", { repos })", () => {
    let found = false;
    walk(file, (c) => {
      if (!ts.isCallExpression(c) || c.expression.getText() !== "t") return;
      const [key, vars] = c.arguments;
      if (key && ts.isStringLiteralLike(key) && key.text === "settings.onPrOpen.legacy" && vars && ts.isObjectLiteralExpression(vars))
        found ||= vars.properties.some((p) => p.name?.getText() === "repos");
    });
    expect(found).toBe(true);
  });

  it("AC-UI-HINT: the block still shows the title and the hint", () => {
    const text = src(FORM);
    expect(text).toContain('t("settings.onPrOpen.title")');
    expect(text).toContain('t("settings.onPrOpen.hint")');
  });
});

describe("ACCOUNT-SKILL: the scheduler wires the account rule", () => {
  it("AC-LEAD-WIRE: runner/main.ts gives apply `postPrSkill: settings.postPrSkill` and no longer `settings.onPrOpen`", () => {
    const text = src("runner/main.ts");
    expect(text).toMatch(/\bpostPrSkill\s*:\s*settings\.postPrSkill\b/);
    expect(text).not.toMatch(/settings\.onPrOpen\b/);
  });
});

describe("ACCOUNT-SKILL: i18n", () => {
  const load = (lang: string) => JSON.parse(src(`lib/i18n/${lang}.json`)).settings.onPrOpen as Record<string, unknown>;
  const en = load("en");
  const pt = load("pt-BR");
  const OLD_HINT = { en: "The ticket's chat runs this skill right after it opens the PR.", pt: "O chat do ticket roda esta skill logo depois de abrir a PR." };

  it("AC-I18N: settings.onPrOpen has the same keys in en and pt-BR", () => {
    expect(Object.keys(pt).sort()).toEqual(Object.keys(en).sort());
  });

  it("AC-I18N-LEGACY: settings.onPrOpen.legacy is a non-empty string with {repos} in both files", () => {
    for (const [lang, d] of [["en", en], ["pt-BR", pt]] as const) {
      expect(typeof d.legacy, lang).toBe("string");
      expect(d.legacy as string, lang).toContain("{repos}");
      expect((d.legacy as string).replace("{repos}", "").trim(), lang).not.toBe("");
    }
  });

  it("AC-I18N-HINT: the hint is new text in both files, and in en it says the setting is for every repo of the client", () => {
    expect(en.hint).not.toBe(OLD_HINT.en);
    expect(pt.hint).not.toBe(OLD_HINT.pt);
    expect(en.hint as string).toMatch(/\bevery repo/i);
  });
});
