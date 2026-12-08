// The client filter on the list pages: from md the chip next to the title (the sidebar picks the client); below md a row
// of pills under the title that scrolls sideways, the active one filled.
import { XIcon } from "lucide-react";
import Link from "next/link";
import { ScrollRow } from "@/components/query-controls";
import type { T } from "@/components/work-order-row";
import { listAccounts } from "@/lib/accounts";
import { clientList } from "@/lib/clients";
import { clientHref } from "@/lib/query";
import { cn } from "@/lib/utils";
import { boardOf, listWorkOrders } from "@/lib/work-orders";

// The filtered client and a link that clears it; nothing for "all".
export function ClientChip({ client, clearHref, t }: { client: string | null; clearHref: string; t: T }) {
  if (client === "all") return null;
  return (
    <span className="hidden h-7 min-w-0 items-center gap-1.5 rounded-[12px] border border-foreground pr-2 pl-2.5 md:flex">
      <span className="shrink-0 text-xs leading-4 text-muted-foreground">{t("workOrders.client")}</span>
      <span className="truncate text-[13px] leading-4 font-medium">{client ?? t("nav.noClient")}</span>
      <Link href={clearHref} prefetch={false} aria-label={t("nav.clearClient")} className="-m-1 shrink-0 rounded-sm p-1 text-neutral-700 hover:text-foreground">
        <XIcon className="size-3" />
      </Link>
    </span>
  );
}

// Todos, every client of the sidebar and "Sem client" when it has work orders; each link keeps the page.
export async function ClientPills({ path, query, t }: { path: string; query: Parameters<typeof clientHref>[1] & { client: string | null }; t: T }) {
  const [list, accounts] = await Promise.all([listWorkOrders(), listAccounts()]);
  const pills = [
    { key: "all", label: t("nav.allClients"), client: "all" as string | null },
    ...clientList({ accounts: accounts.map((a) => a.name), workOrders: boardOf(list).clients }).map((c) => ({
      key: c.name ?? "none",
      label: c.name ?? t("nav.noClient"),
      client: c.name,
    })),
  ];
  return (
    <ScrollRow label={t("nav.clients")} className="gap-2 md:hidden">
      {pills.map((p) => (
        <Link
          key={p.key}
          href={clientHref(path, query, p.client)}
          prefetch={false}
          aria-current={query.client === p.client ? "page" : undefined}
          className={cn(
            "flex h-8 shrink-0 items-center rounded-full border px-3 text-[13px] leading-4 whitespace-nowrap text-neutral-700",
            query.client === p.client && "border-primary bg-primary font-medium text-primary-foreground",
          )}
        >
          {p.label}
        </Link>
      ))}
    </ScrollRow>
  );
}
