"use client";
// Refreshes the server data every 10 s while the page is open: a tick is skipped while the last refresh still runs or
// the tab is hidden (lib/refresh.ts). The Log page's switch pauses it.
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Switch } from "@/components/ui/switch";
import { nextRefresh } from "@/lib/refresh";

const Live = createContext<{ live: boolean; setLive: (live: boolean) => void }>({ live: true, setLive: () => {} });

export function AutoRefresh({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [live, setLive] = useState(true);
  const [pending, startTransition] = useTransition();
  // A change of `pending` restarts the interval: the next refresh comes 10 s after the last one finished.
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => {
      if (nextRefresh({ pending, hidden: document.visibilityState === "hidden" })) startTransition(() => router.refresh());
    }, 10_000);
    return () => clearInterval(id);
  }, [live, pending, router]);
  return <Live.Provider value={{ live, setLive }}>{children}</Live.Provider>;
}

export function LiveSwitch() {
  const { live, setLive } = useContext(Live);
  const { t } = useI18n();
  return (
    <label className="flex min-h-9 items-center gap-2 text-sm font-medium md:min-h-0">
      <Switch checked={live} onCheckedChange={setLive} />
      {t("log.live")}
    </label>
  );
}
