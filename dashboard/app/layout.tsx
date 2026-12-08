import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { AutoRefresh } from "@/components/auto-refresh";
import { I18nProvider } from "@/components/i18n-provider";
import { Sidebar, TabBar } from "@/components/sidebar";
import { UnreadBadge } from "@/components/unread-badge";
import { listAccounts } from "@/lib/accounts";
import { accountBars } from "@/lib/chat-view";
import { listChats } from "@/lib/chats";
import { clientList } from "@/lib/clients";
import { getI18n } from "@/lib/i18n/server";
import { tailnetStatus } from "@/lib/tailnet";
import { readLimits } from "@/lib/usage-limits";
import { boardOf, listWorkOrders } from "@/lib/work-orders";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: "jidoka", description: t("meta.description") };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [{ locale }, workOrders, chats, limits, tailnet, accounts] = await Promise.all([
    getI18n(),
    listWorkOrders(),
    listChats(),
    readLimits(),
    tailnetStatus(),
    listAccounts(),
  ]);
  const { counts, clients } = boardOf(workOrders);
  const unread = (
    <Suspense fallback={null}>
      <UnreadBadge />
    </Suspense>
  );
  return (
    <html lang={locale} className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full bg-background text-foreground">
        <I18nProvider locale={locale}>
          <AutoRefresh>
            <Sidebar total={counts.all} chats={chats.length} clients={clientList({ accounts: accounts.map((a) => a.name), workOrders: clients })} bars={accountBars(limits)} unread={unread} tailnet={tailnet?.self ?? null} />
            <main className="flex w-full max-w-[1440px] min-w-0 flex-col gap-[18px] px-5 pt-5 pb-24 md:gap-6 md:px-10 md:pt-7 md:pb-10">{children}</main>
            <TabBar chats={chats.length} unread={unread} />
          </AutoRefresh>
        </I18nProvider>
      </body>
    </html>
  );
}
