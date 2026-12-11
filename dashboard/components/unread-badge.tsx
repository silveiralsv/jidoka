// The count of unread Linear notifications across accounts, for the Notificações link. Render it inside Suspense:
// a slow Linear never holds the page.
import { getNotifications, unreadCount } from "@/lib/notifications";
import { cn } from "@/lib/utils";

export async function UnreadBadge({ className }: { className?: string }) {
  const n = unreadCount(await getNotifications().catch(() => []));
  if (!n) return null;
  return (
    <span className={cn("flex h-4 min-w-4 items-center justify-center rounded-full bg-auto px-1 font-mono text-[11px] leading-none font-medium text-white", className)}>
      {n}
    </span>
  );
}
