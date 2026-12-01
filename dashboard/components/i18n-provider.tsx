"use client";
import { createContext, useContext, useMemo } from "react";
import { dictOf, formatters, translator, type Locale } from "@/lib/i18n";

const I18n = createContext<Locale>("en");

export function I18nProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return <I18n.Provider value={locale}>{children}</I18n.Provider>;
}

export function useI18n() {
  const locale = useContext(I18n);
  return useMemo(() => ({ locale, t: translator(dictOf(locale)), fmt: formatters(locale) }), [locale]);
}
