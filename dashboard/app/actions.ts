"use server";
import { cookies } from "next/headers";
import { toLocale } from "@/lib/i18n";

// Saves the language the user picked in the header.
export async function setLanguage(value: string) {
  const locale = toLocale(value);
  if (locale) (await cookies()).set("lang", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
}
