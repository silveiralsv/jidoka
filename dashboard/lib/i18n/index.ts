// The dictionaries and the Intl formatters. No i18n library: two JSON files with the same keys.
import en from "./en.json";
import ptBR from "./pt-BR.json";

export const LOCALES = ["en", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];
export type Dict = typeof en;

const dictionaries: Record<Locale, Dict> = { en, "pt-BR": ptBR };
export const dictOf = (locale: Locale) => dictionaries[locale];

// "pt", "pt-BR", "pt_BR" -> "pt-BR"; anything else that is not a locale -> null.
export function toLocale(value: string | undefined | null): Locale | null {
  const v = (value ?? "").trim().replace("_", "-").toLowerCase();
  if (v.startsWith("pt")) return "pt-BR";
  if (v.startsWith("en")) return "en";
  return null;
}

export type Vars = Record<string, string | number>;
// A translator as the components take it (getI18n's or useI18n's `t`).
export type T = (key: string, vars?: Vars) => string;

// t("overview.kpi.autoIntake", { n: 3 }): the text at that key, with {n} replaced.
export function translator(dict: Dict) {
  return (key: string, vars?: Vars): string => {
    const value = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
    const text = typeof value === "string" ? value : key;
    return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text;
  };
}

// "Nov 25" in en, "25 nov" in pt-BR.
function shortDate(locale: Locale) {
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  return (d: Date) => {
    const parts = day.formatToParts(d);
    const month = parts.find((p) => p.type === "month")?.value.replace(/\.$/, "") ?? "";
    const dayNum = parts.find((p) => p.type === "day")?.value ?? "";
    return locale === "en" ? `${month} ${dayNum}` : `${dayNum} ${month}`;
  };
}
const shortDates = new Map<Locale, (d: Date) => string>();

// The date of a list row: "now" under a minute (or a date after `now`), whole minutes under an hour, whole hours the
// same local day, "yesterday" the local day before, else the short date ("Dec 3"; "Dec 3, 2025" in another year).
// "—" without a date. Pure: `now` comes in.
export function relTime(date: Date | null, now: Date, locale: Locale): string {
  if (!date) return "—";
  const t = translator(dictOf(locale));
  const min = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (min < 1) return t("time.now");
  if (min < 60) return t("time.minutes", { n: min });
  if (date.toDateString() === now.toDateString()) return t("time.hours", { n: Math.floor(min / 60) });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return t("time.yesterday");
  if (!shortDates.has(locale)) shortDates.set(locale, shortDate(locale));
  const day = shortDates.get(locale)!(date);
  return date.getFullYear() === now.getFullYear() ? day : t("time.otherYear", { date: day, year: date.getFullYear() });
}

export function formatters(locale: Locale) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const usd = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const usdCents = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const exact = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });
  const big = (v: number) => Math.abs(v) >= 10 || v === 0;
  const date = shortDate(locale);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

  return {
    number: (v: number) => number.format(v),
    // US$ without the symbol, for lists whose header says "US$".
    money: (v: number) => (big(v) ? number : decimal).format(v),
    currency: (v: number) => (big(v) ? usd : usdCents).format(v),
    tokens: (v: number) => compact.format(v),
    percent: (v: number) => percent.format(Number.isFinite(v) ? v : 0),
    date,
    // "YYYY-MM-DD" (a local day) -> "Nov 25"
    day: (key: string) => {
      const [y, m, d] = key.split("-").map(Number);
      return date(new Date(y, m - 1, d));
    },
    time: (d: Date) => time.format(d),
    // "16:06" today, "Nov 25 16:06" before.
    when: (d: Date, now = new Date()) => (sameDay(d, now) ? time.format(d) : `${date(d)} ${time.format(d)}`),
    // The time left until `d`: "48 min", "3h12", "2d 4h"; "0 min" when it is past.
    until: (d: Date, now = new Date()) => {
      const min = Math.max(0, Math.round((d.getTime() - now.getTime()) / 60000));
      if (min < 60) return `${min} min`;
      if (min < 1440) return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
      return `${Math.floor(min / 1440)}d ${Math.floor((min % 1440) / 60)}h`;
    },
    // How long since `d`, in whole units: "42 min", "3 h", "2 d" (an alarm's "for 42 min").
    duration: (d: Date, now = new Date()) => {
      const min = Math.max(0, Math.floor((now.getTime() - d.getTime()) / 60000));
      return min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
    },
    // The date of a list row (relTime), and its exact date for the hover.
    ago: (d: Date | null, now = new Date()) => relTime(d, now, locale),
    exact: (d: Date) => exact.format(d),
  };
}
export type Fmt = ReturnType<typeof formatters>;
