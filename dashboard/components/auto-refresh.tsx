"use client";
// Refreshes the server data every 10 s while the page is open: a tick is skipped while the last refresh still runs or
// the tab is hidden (lib/refresh.ts).
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { nextRefresh } from "@/lib/refresh";

export function AutoRefresh({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // A change of `pending` restarts the interval: the next refresh comes 10 s after the last one finished.
  useEffect(() => {
    const id = setInterval(() => {
      if (nextRefresh({ pending, hidden: document.visibilityState === "hidden" })) startTransition(() => router.refresh());
    }, 10_000);
    return () => clearInterval(id);
  }, [pending, router]);
  return children;
}
