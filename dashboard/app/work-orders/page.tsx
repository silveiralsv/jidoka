// An old Work orders link: the list is Tasks now (RF1), with the same query (the needs_you tab is ?needs=1).
import { redirect } from "next/navigation";
import { tasksRedirect, type SearchParams } from "@/lib/query";

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  redirect(tasksRedirect(null, await searchParams));
}
