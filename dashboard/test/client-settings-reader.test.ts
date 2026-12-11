// JIDOKA-ENXUTO P7: lib/client-settings.ts is the ONE reader of settings.json for the client model. lib/accounts.ts
// (the explicit repo -> account entries) and runner/main.ts (maxParallel) take their settings from readClientSettings and
// no longer open the file themselves. A source check: these files load before the module exists.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("one reader of settings.json", () => {
  const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("lib/accounts.ts and runner/main.ts take their settings from lib/client-settings.ts and never open settings.json themselves", () => {
    for (const rel of ["../lib/accounts.ts", "../runner/main.ts"]) {
      const text = src(rel);
      expect(text, rel).toMatch(/from\s+["'][./]+(lib\/)?client-settings["']/);
      expect(text, rel).toMatch(/readClientSettings/);
      expect(text, rel).not.toMatch(/settingsFile/);
    }
  });
});
