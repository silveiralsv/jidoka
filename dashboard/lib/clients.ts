// The client filter of every list. A client is an account name, null ("no client") or "all" (no filter).
type Entry = { name: string | null; count: number };

// The sidebar's clients: every account (count 0 without work orders) and any work-order client that is not an account,
// by name; then the work orders without a client, when there are any. count: the work orders of the client.
export function clientList({ accounts, workOrders }: { accounts: readonly string[]; workOrders: readonly Entry[] }): Entry[] {
  const counts = new Map(workOrders.map((w) => [w.name, w.count]));
  const names = [...new Set([...accounts, ...workOrders.flatMap((w) => (w.name === null ? [] : [w.name]))])].sort((a, b) => a.localeCompare(b));
  return [...names.map((name) => ({ name, count: counts.get(name) ?? 0 })), ...(counts.has(null) ? [{ name: null, count: counts.get(null)! }] : [])];
}

export const matchesClient = (account: string | null, client: string | null) => client === "all" || account === client;
