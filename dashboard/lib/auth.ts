// Who may write from the dashboard (send to a chat, approve a plan, save a setting). The identity is the one
// `tailscale serve` puts in the request: the owner's Tailscale-User-Login, or a local request (127.0.0.1 / localhost)
// with no Tailscale header at all.
const LOCAL = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

export function canSend(headers: Headers | Record<string, string>, env: { owner?: string } = {}): boolean {
  const h = new Map([...(headers instanceof Headers ? headers : Object.entries(headers))].map(([k, v]) => [k.toLowerCase(), v]));
  const owner = (env.owner ?? process.env.JIDOKA_DASHBOARD_OWNER ?? "").trim().toLowerCase();
  const login = h.get("tailscale-user-login");
  if (login !== undefined) return owner !== "" && login.trim().toLowerCase() === owner;
  if ([...h.keys()].some((k) => k.startsWith("tailscale-"))) return false;
  return LOCAL.test(h.get("host") ?? "");
}

// Whether the screen offers a write control. The same answer as canSend: the server still refuses on its own.
export const mayWrite = (headers: Headers | Record<string, string>): boolean => canSend(headers);
