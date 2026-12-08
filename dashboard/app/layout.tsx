import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { AutoRefresh } from "@/components/auto-refresh";
import { I18nProvider } from "@/components/i18n-provider";
import { Sidebar, TabBar } from "@/components/sidebar";
import { UnreadBadge } from "@/components/unread-badge";
import { listBoards } from "@/lib/boards";
import { accountBars } from "@/lib/chat-view";
import { listChats } from "@/lib/chats";
import { getI18n } from "@/lib/i18n/server";
import { tailnetStatus } from "@/lib/tailnet";
import { boardCounts } from "@/lib/task-view";
import { listTasks } from "@/lib/tasks";
import { readLimits } from "@/lib/usage-limits";
import "./globals.css";

// Every page reads this machine's live state (and the layout the trackers, through listTasks): none is rendered at
// build time.
export const dynamic = "force-dynamic";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: "jidoka", description: t("meta.description") };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [{ locale }, { tasks }, boards, chats, limits, tailnet] = await Promise.all([getI18n(), listTasks(), listBoards(), listChats(), readLimits(), tailnetStatus()]);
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
            <Sidebar boards={boardCounts(tasks, boards)} chats={chats.length} bars={accountBars(limits)} unread={unread} tailnet={tailnet?.self ?? null} />
            <main className="flex w-full max-w-[1440px] min-w-0 flex-col gap-[18px] px-5 pt-5 pb-24 md:gap-6 md:px-10 md:pt-7 md:pb-10">{children}</main>
            <TabBar chats={chats.length} unread={unread} />
          </AutoRefresh>
        </I18nProvider>
      </body>
    </html>
  );
}
