// SHORTCUT · the dashboard's texts: the Shortcut row of Settings has its own keys `settings.shortcut.*` (a copy of the
// Linear row's), every saveShortcutToken error has a message, the auto-intake hint names both trackers, and the
// Notificações page has the "Shortcut has no notifications" line (`notifications.shortcutOnly`). en and pt-BR have the
// same keys (the general check is test/i18n.test.ts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Tree = Record<string, unknown>;
const load = (lang: string): Tree => JSON.parse(readFileSync(new URL(`../lib/i18n/${lang}.json`, import.meta.url), "utf8"));
const keys = (o: Tree, prefix = ""): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Tree, `${prefix}${k}.`) : [`${prefix}${k}`]));
const at = (o: Tree, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Tree)[k] : undefined), o);
const LANGS = ["en", "pt-BR"] as const;

describe("settings.shortcut", () => {
  it("exists in both languages with the same key set", () => {
    const [en, pt] = LANGS.map((l) => at(load(l), "settings.shortcut") as Tree | undefined);
    expect(en).toBeTypeOf("object");
    expect(pt).toBeTypeOf("object");
    expect(keys(pt!).sort()).toEqual(keys(en!).sort());
  });

  it("has every key of the Linear row (the same row, its own texts)", () => {
    for (const l of LANGS) {
      const tree = load(l);
      const linear = keys(at(tree, "settings.linear") as Tree).filter((k) => !k.startsWith("error."));
      const shortcut = keys((at(tree, "settings.shortcut") as Tree) ?? {});
      for (const k of linear) expect(shortcut, `${l}: settings.shortcut.${k}`).toContain(k);
      expect(String(at(tree, "settings.shortcut.label")), l).toMatch(/Shortcut/);
      expect(String(at(tree, "settings.shortcut.saved")), l).toContain("{workspace}");
    }
  });

  for (const code of ["shortcut_auth", "shortcut_v4_token", "shortcut_unavailable"])
    it(`the error ${code} has a message in both languages (settings.shortcut.error.* or settings.error.*)`, () => {
      for (const l of LANGS) {
        const tree = load(l);
        const msg = at(tree, `settings.shortcut.error.${code}`) ?? at(tree, `settings.error.${code}`);
        expect(typeof msg === "string" && msg.trim() !== "", `${l} ${code}`).toBe(true);
      }
    });

  it("the v4 message says this version needs a v3 (legacy) token", () => {
    for (const l of LANGS) {
      const tree = load(l);
      const msg = String(at(tree, "settings.shortcut.error.shortcut_v4_token") ?? at(tree, "settings.error.shortcut_v4_token"));
      expect(msg, l).toMatch(/v3|legacy/i);
    }
  });

  it("the auto-intake 'needs' text names Linear and Shortcut", () => {
    for (const l of LANGS) {
      const msg = String(at(load(l), "settings.autoIntake.needs"));
      expect(msg, l).toMatch(/Linear/);
      expect(msg, l).toMatch(/Shortcut/);
    }
  });
});

describe("notifications.shortcutOnly", () => {
  it("exists in both languages and says Shortcut", () => {
    for (const l of LANGS) {
      const msg = at(load(l), "notifications.shortcutOnly");
      expect(typeof msg === "string" && msg.trim() !== "", l).toBe(true);
      expect(String(msg), l).toMatch(/Shortcut/);
    }
  });
});
