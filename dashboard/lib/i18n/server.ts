import { cookies } from "next/headers";
import { dictOf, formatters, toLocale, translator, type Locale } from ".";

// The cookie `lang`, else JIDOKA_LANGUAGE, else en.
export async function getLocale(): Promise<Locale> {
  return toLocale((await cookies()).get("lang")?.value) ?? toLocale(process.env.JIDOKA_LANGUAGE) ?? "en";
}

export async function getI18n() {
  const locale = await getLocale();
  return { locale, t: translator(dictOf(locale)), fmt: formatters(locale) };
}
