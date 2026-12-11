// An old work order link: its task page (getTask finds a task by its work order's folder too), with the same query.
import { redirect } from "next/navigation";
import { tasksRedirect, type SearchParams } from "@/lib/query";

export default async function WorkOrderPage({ params, searchParams }: { params: Promise<{ ticket: string }>; searchParams: Promise<SearchParams> }) {
  const [{ ticket }, sp] = await Promise.all([params, searchParams]);
  let id = ticket;
  try {
    id = decodeURIComponent(ticket);
  } catch {}
  redirect(tasksRedirect(id, sp));
}
