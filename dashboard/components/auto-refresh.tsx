"use client";
// Refreshes the server data every 10 s while the page is open. The Log page's switch pauses it.
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Switch } from "@/components/ui/switch";

const Live = createContext<{ live: boolean; setLive: (live: boolean) => void }>({ live: true, setLive: () => {} });

export function AutoRefresh({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [live, setLive] = useState(true);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(id);
  }, [live, router]);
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
