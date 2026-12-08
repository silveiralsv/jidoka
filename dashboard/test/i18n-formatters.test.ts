// JIDOKA-FLUXO F1 · phase 1 safety net: the date formatters of lib/i18n/index.ts `formatters(locale)` that the row date
// (relTime, AC5) sits next to and must not change: date, day, when, until. No test pinned them before.
// TZ is fixed by vitest.config.ts (-03:00); every date is built with the local constructor.
import { describe, expect, it } from "vitest";
import { formatters } from "../lib/i18n";

const NOW = new Date(2026, 11, 8, 15, 0); // 2026-12-08 15:00 local

describe("formatters: date and day", () => {
  it("date is the day and the short month: 'Dec 3' in en, '3 dez' in pt-BR (no trailing dot)", () => {
    expect(formatters("en").date(new Date(2026, 11, 3))).toBe("Dec 3");
    expect(formatters("pt-BR").date(new Date(2026, 11, 3))).toBe("3 dez");
    expect(formatters("en").date(new Date(2026, 0, 15))).toBe("Jan 15");
    expect(formatters("pt-BR").date(new Date(2026, 0, 15))).toBe("15 jan");
    expect(formatters("pt-BR").date(new Date(2026, 4, 15))).toBe("15 mai");
  });

  it("day reads a YYYY-MM-DD local day", () => {
    expect(formatters("en").day("2026-11-25")).toBe("Nov 25");
    expect(formatters("pt-BR").day("2026-11-25")).toBe("25 nov");
  });
});

describe("formatters: when and until", () => {
  it("when is the time today, else the date and the time", () => {
    for (const l of ["en", "pt-BR"] as const) expect(formatters(l).when(new Date(2026, 11, 8, 9, 5), NOW)).toBe("09:05");
    expect(formatters("en").when(new Date(2026, 11, 3, 9, 5), NOW)).toBe("Dec 3 09:05");
    expect(formatters("pt-BR").when(new Date(2026, 11, 3, 9, 5), NOW)).toBe("3 dez 09:05");
  });

  it("until is the time left: minutes, then h and minutes, then days and hours; 0 min when past", () => {
    const f = formatters("pt-BR");
    expect(f.until(new Date(2026, 11, 8, 15, 48), NOW)).toBe("48 min");
    expect(f.until(new Date(2026, 11, 8, 18, 12), NOW)).toBe("3h12");
    expect(f.until(new Date(2026, 11, 10, 19, 30), NOW)).toBe("2d 4h");
    expect(f.until(new Date(2026, 11, 8, 14, 0), NOW)).toBe("0 min");
  });
});
