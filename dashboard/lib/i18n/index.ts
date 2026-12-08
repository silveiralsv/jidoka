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

// t("overview.kpi.autoIntake", { n: 3 }): the text at that key, with {n} replaced.
export function translator(dict: Dict) {
  return (key: string, vars?: Vars): string => {
    const value = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
    const text = typeof value === "string" ? value : key;
    return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text;
  };
}

export function formatters(locale: Locale) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const usd = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const usdCents = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const big = (v: number) => Math.abs(v) >= 10 || v === 0;

  // "Nov 25" in en, "25 nov" in pt-BR.
  const date = (d: Date) => {
    const parts = day.formatToParts(d);
    const month = parts.find((p) => p.type === "month")?.value.replace(/\.$/, "") ?? "";
    const dayNum = parts.find((p) => p.type === "day")?.value ?? "";
    return locale === "en" ? `${month} ${dayNum}` : `${dayNum} ${month}`;
  };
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
    ago: (d: Date, now = new Date()) => {
      const min = Math.round((d.getTime() - now.getTime()) / 60000);
      if (Math.abs(min) < 60) return relative.format(min, "minute");
      if (Math.abs(min) < 1440) return relative.format(Math.round(min / 60), "hour");
      return relative.format(Math.round(min / 1440), "day");
    },
  };
}
export type Fmt = ReturnType<typeof formatters>;
