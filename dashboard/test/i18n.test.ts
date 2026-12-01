import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const load = (lang: string) => JSON.parse(readFileSync(new URL(`../lib/i18n/${lang}.json`, import.meta.url), "utf8"));

// Every leaf as "a.b.c"; nested objects are namespaces.
const keys = (o: Record<string, unknown>, prefix = ""): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
const leaves = (o: Record<string, unknown>): unknown[] =>
  Object.values(o).flatMap((v) => (v && typeof v === "object" ? leaves(v as Record<string, unknown>) : [v]));

it("AC9: en and pt-BR have the same keys", () => {
  const en = load("en");
  const pt = load("pt-BR");

  expect(keys(en).length).toBeGreaterThan(0);
  expect(keys(pt).sort()).toEqual(keys(en).sort());
  for (const v of [...leaves(en), ...leaves(pt)]) expect(typeof v === "string" && v.trim() !== "").toBe(true);
});
