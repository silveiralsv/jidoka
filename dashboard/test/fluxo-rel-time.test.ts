// JIDOKA-FLUXO F1 · AC5 (RF8): the date of a list row. One pure formatter in lib/i18n/index.ts (the module of `fmt`):
//   `relTime(date: Date | null, now: Date, locale: Locale): string`
// - under 1 minute (and a date after `now`): "agora" / "now";
// - under 1 hour: whole minutes, rounded down: "há N min" / "N min ago";
// - the same local day: whole hours, rounded down: "há N h" / "N h ago";
// - the local day before: "ontem" / "yesterday" (minutes still win under 1 hour, across midnight);
// - older, this year: day and short month, as fmt.date: "3 dez" / "Dec 3";
// - another year: "3 dez 2025" / "Dec 3, 2025";
// - null: an em dash "—".
// `formatters(locale).ago(d, now)` is the same formatter (the Chats, Notificações and Configurações screens already call
// fmt.ago): one format everywhere.
// TZ is fixed by vitest.config.ts (-03:00); every date is built with the local constructor.
import { describe, expect, it } from "vitest";
import type { Locale } from "../lib/i18n";

type RelTime = (date: Date | null, now: Date, locale: Locale) => string;
const relTime = async () => ((await import("../lib/i18n")) as unknown as { relTime: RelTime }).relTime;

const NOW = new Date(2026, 11, 8, 15, 0); // 2026-12-08 15:00 local
const at = (d: number, h: number, m = 0, s = 0, month = 11, year = 2026) => new Date(year, month, d, h, m, s);

// [what, date, now, pt-BR, en]
const CASES: [string, Date | null, Date, string, string][] = [
  ["the same second", NOW, NOW, "agora", "now"],
  ["59 s ago", at(8, 14, 59, 1), NOW, "agora", "now"],
  ["a date 5 min after now (clock skew)", at(8, 15, 5), NOW, "agora", "now"],
  ["60 s ago", at(8, 14, 59), NOW, "há 1 min", "1 min ago"],
  ["12 min ago", at(8, 14, 48), NOW, "há 12 min", "12 min ago"],
  ["59 min 59 s ago", at(8, 14, 0, 1), NOW, "há 59 min", "59 min ago"],
  ["1 h ago", at(8, 14, 0), NOW, "há 1 h", "1 h ago"],
  ["1 h 59 min ago", at(8, 13, 1), NOW, "há 1 h", "1 h ago"],
  ["14 h ago, the same day", at(8, 1, 0), NOW, "há 14 h", "14 h ago"],
  ["yesterday", at(7, 16, 0), NOW, "ontem", "yesterday"],
  ["yesterday, early", at(7, 0, 5), NOW, "ontem", "yesterday"],
  ["20 min ago, across midnight", at(7, 23, 50), at(8, 0, 10), "há 20 min", "20 min ago"],
  ["2 h 30 min ago, across midnight", at(7, 23, 0), at(8, 1, 30), "ontem", "yesterday"],
  ["two days ago", at(6, 12, 0), NOW, "6 dez", "Dec 6"],
  ["5 days ago", at(3, 9, 0), NOW, "3 dez", "Dec 3"],
  ["earlier this year", at(15, 9, 0, 0, 0), NOW, "15 jan", "Jan 15"],
  ["another year", at(3, 9, 0, 0, 11, 2025), NOW, "3 dez 2025", "Dec 3, 2025"],
  ["null", null, NOW, "—", "—"],
];

describe("AC5: relTime(date, now, locale)", () => {
  it.each(CASES)("AC5: %s: pt-BR %j", async (_, date, now, pt) => {
    expect((await relTime())(date, now, "pt-BR")).toBe(pt);
  });

  it.each(CASES)("AC5: %s: en %j", async (_, date, now, __, en) => {
    expect((await relTime())(date, now, "en")).toBe(en);
  });

  it("AC5: pure: the same input gives the same text, and the dates are not changed", async () => {
    const f = await relTime();
    const d = at(8, 14, 48);
    const before = d.getTime();
    expect(f(d, NOW, "pt-BR")).toBe(f(d, NOW, "pt-BR"));
    expect(d.getTime()).toBe(before);
  });
});

describe("AC5: fmt.ago is the same formatter", () => {
  it("AC5: formatters(locale).ago(d, now) === relTime(d, now, locale) for every dated case", async () => {
    const { formatters } = await import("../lib/i18n");
    const f = await relTime();
    for (const locale of ["pt-BR", "en"] as const)
      for (const [what, date, now] of CASES) if (date) expect(formatters(locale).ago(date, now), `${locale} ${what}`).toBe(f(date, now, locale));
  });
});
