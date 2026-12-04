import { redirect } from "next/navigation";
import { href, readQuery, type SearchParams } from "@/lib/query";

// The Plans tab became Work orders.
export default async function PlansPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  redirect(href("/work-orders", readQuery(await searchParams)));
}
