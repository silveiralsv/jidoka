import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AutoRefresh } from "@/components/auto-refresh";
import { Header } from "@/components/header";
import { I18nProvider } from "@/components/i18n-provider";
import { getCtoSummary } from "@/lib/data";
import { getI18n } from "@/lib/i18n/server";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: "jidoka", description: t("meta.description") };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [{ locale }, summary] = await Promise.all([getI18n(), getCtoSummary()]);
  return (
    <html lang={locale} className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <I18nProvider locale={locale}>
          <AutoRefresh>
            <Header ctos={summary.names} withData={summary.withData} total={summary.total} />
            <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 p-4 md:gap-6 md:p-6">{children}</main>
          </AutoRefresh>
        </I18nProvider>
      </body>
    </html>
  );
}
