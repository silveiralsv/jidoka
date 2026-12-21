// Reads from the Shortcut REST API v3 with a workspace API token: the token's member and workspace, its unstarted
// stories, every story it owns in an open state or recently done, and the story or epic behind a pasted URL. The routes
// and header rules are the verified ones of the SHORTCUT shortcut-contract.md. One write: `move`, a story to a column of
// its workflow (runner/board.ts); every other call is read-only. Nothing logs, and no error carries the token or a
// response body.

const API = "https://api.app.shortcut.com/api/v3";

export type ShortcutErrorKind = "auth" | "rate_limited" | "not_found" | "network" | "api";

export class ShortcutError extends Error {
  kind: ShortcutErrorKind;
  constructor(kind: ShortcutErrorKind, message: string) {
    super(message);
    this.name = "ShortcutError";
    this.kind = kind;
  }
}

export type Member = { id: string; name: string; workspace: { name: string; urlKey: string } };
// `priority`: the value of the workspace's "Priority" custom field, 1 for its first value (Highest) and up; null when
// the story has none or the workspace has no such field.
export type TodoStory = { identifier: string; title: string; url: string; updatedAt: Date | null; epic: string | null; parent: string | null; priority: number | null };
// `position`: where the state's column stands in its workflow.
export type ShortcutTask = TodoStory & { state: "backlog" | "todo" | "started" | "done"; stateName: string | null; position: number };
// A column of a workflow, in board order: `ref` is the state's id. A story as the board has it now: `ref` its id.
export type ShortcutColumn = { ref: string; name: string; type: "backlog" | "todo" | "started" | "done" | "canceled" };
export type ShortcutFound = { ref: string; identifier: string; team: string; column: string; type: ShortcutColumn["type"]; mine: boolean };
export type ShortcutRef = { kind: "story" | "epic"; workspace: string; id: string };
export type Resolved =
  | { kind: "issue"; identifier: string; title: string; url: string; parent: string | null; epic: string | null }
  | { kind: "project"; name: string; url: string; identifier: string; issues: { identifier: string; title: string; url: string }[] };

type Story = {
  id: number;
  name: string;
  app_url: string;
  updated_at: string | null;
  archived: boolean;
  epic_id?: number | null;
  parent_story_id?: number | null;
  workflow_state_id?: number;
  workflow_id?: number;
  owner_ids?: string[];
  custom_fields?: { field_id: string; value_id: string }[];
  started?: boolean;
  completed?: boolean;
};
type Epic = { id: number; name: string; app_url: string };
type Workflow = { id: number; states: { id: number; name: string; type: string }[] };
type CustomField = { canonical_name?: string | null; name: string; values?: { id: string; position: number }[] };

// The task state of a workflow state type (compared lowercase).
const STATE: Record<string, ShortcutTask["state"]> = { backlog: "backlog", unstarted: "todo", started: "started", done: "done" };
const stateOf = (type: string) => (Object.hasOwn(STATE, type.toLowerCase()) ? STATE[type.toLowerCase()] : undefined);
const DAY = 86_400_000;

const ticket = (s: Story) => ({ identifier: `sc-${s.id}`, title: s.name, url: s.app_url });
// The work orders a story can join (lib/plan-match.ts). No parent_story_id field when the Sub-task feature is off.
const parents = (s: Story) => ({
  epic: s.epic_id != null ? `sc-epic-${s.epic_id}` : null,
  parent: s.parent_story_id != null ? `sc-${s.parent_story_id}` : null,
});

// Only the parsed form of a Shortcut story or epic URL (https, host exactly app.shortcut.com, no port); null for
// anything else. The URL shape is not documented: `/<workspace>/story|epic/<digits>[/<slug>]`, as app_url is written.
export function parseShortcutUrl(text: string): ShortcutRef | null {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.host !== "app.shortcut.com") return null;
  const [workspace, kind, id = ""] = u.pathname.split("/").slice(1);
  if (!workspace || (kind !== "story" && kind !== "epic") || !/^\d+$/.test(id)) return null;
  return { kind, workspace, id };
}

export function createShortcut(o: { token: string; fetch?: typeof fetch; now?: () => number }) {
  const now = o.now ?? Date.now;
  async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      // The token goes in Shortcut-Token, bare: never Authorization, never Bearer.
      res = await (o.fetch ?? fetch)(`${API}/${path}`, {
        method,
        headers: { "Shortcut-Token": o.token, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      // The fetch error's text can quote the request, so it is not passed on.
      throw new ShortcutError("network", "Shortcut request failed");
    }
    // Error bodies are not documented (and may echo the request): only the status is used.
    const kind = res.status === 401 ? "auth" : res.status === 429 ? "rate_limited" : res.status === 404 ? "not_found" : res.ok ? null : "api";
    if (kind) throw new ShortcutError(kind, `Shortcut: HTTP ${res.status}`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new ShortcutError("api", `Shortcut: HTTP ${res.status}, not JSON`);
    }
  }

  // Inside resolveUrl only: a story or epic that is missing or not visible to the token is a 404.
  const orNull = <T>(p: Promise<T>) =>
    p.catch((e) => {
      if (e instanceof ShortcutError && e.kind === "not_found") return null;
      throw e;
    });

  // The token's member, asked once per client (myTodo needs its id); a failed ask is asked again next time.
  let me: Promise<Member> | undefined;
  const member = (): Promise<Member> =>
    (me ??= call<{ id: string; name: string; workspace2: { name: string; url_slug: string } }>("GET", "member")
      .then((m) => ({ id: m.id, name: m.name, workspace: { name: m.workspace2.name, urlKey: m.workspace2.url_slug } }))
      .catch((e) => {
        me = undefined;
        throw e;
      }));

  // The workspace's workflow states by id, asked once per client like the member: a story carries its state's id only.
  let flows: Promise<Map<number, { name: string; state: ShortcutTask["state"] | undefined; position: number; workflow: number }>> | undefined;
  const workflowStates = () =>
    (flows ??= call<Workflow[]>("GET", "workflows")
      .then((list) => new Map(list.flatMap((w) => w.states.map((st, position) => [st.id, { name: st.name, state: stateOf(st.type), position, workflow: w.id }] as const))))
      .catch((e) => {
        flows = undefined;
        throw e;
      }));

  // The rank of each value of the "Priority" custom field by its id, asked once per client, and only when a story carries a custom
  // field. A workspace without the field, or a failed ask, gives no priorities: the stories still list.
  let ranks: Promise<Map<string, number>> | undefined;
  const priorities = () =>
    (ranks ??= call<CustomField[]>("GET", "custom-fields")
      .then((fields) => {
        const f = fields.find((x) => x.canonical_name === "priority") ?? fields.find((x) => x.name.toLowerCase() === "priority");
        return new Map((f?.values ?? []).map((v) => [v.id, v.position + 1] as const));
      })
      .catch(() => new Map<string, number>()));
  const ranksFor = async (stories: Story[]) => (stories.some((s) => s.custom_fields?.length) ? priorities() : new Map<string, number>());
  const priorityOf = (s: Story, rank: Map<string, number>) => s.custom_fields?.map((c) => rank.get(c.value_id)).find((r) => r !== undefined) ?? null;

  return {
    member,

    // The unstarted stories the token's member owns, in the API's order (one request, no pagination); archived ones left out.
    async myTodo(): Promise<TodoStory[]> {
      const { id } = await member();
      const stories = await call<Story[]>("POST", "stories/search", { owner_ids: [id], workflow_state_types: ["unstarted"], archived: false });
      const rank = await ranksFor(stories);
      return stories.filter((s) => !s.archived).map((s) => ({ ...ticket(s), updatedAt: s.updated_at ? new Date(s.updated_at) : null, ...parents(s), priority: priorityOf(s, rank) }));
    },

    // Every story the token's member owns (RF1), in the API's order: one search for the four state types, not archived.
    // A done story counts only when updated on or after `doneSince` (default 14 days before now). A state the workflows
    // did not list (added since they were asked) is read from the story's own flags, with no name. Read-only.
    async myTasks({ doneSince = new Date(now() - 14 * DAY) }: { doneSince?: Date } = {}): Promise<ShortcutTask[]> {
      const [{ id }, states] = await Promise.all([member(), workflowStates()]);
      const stories = await call<Story[]>("POST", "stories/search", { owner_ids: [id], workflow_state_types: ["backlog", "unstarted", "started", "done"], archived: false });
      const rank = await ranksFor(stories);
      return stories.flatMap((s) => {
        const known = s.workflow_state_id === undefined ? undefined : states.get(s.workflow_state_id);
        const state = known?.state ?? (s.completed ? "done" : s.started ? "started" : "todo");
        const updatedAt = s.updated_at ? new Date(s.updated_at) : null;
        if (s.archived || (state === "done" && !(updatedAt && updatedAt >= doneSince))) return [];
        return [{ ...ticket(s), updatedAt, ...parents(s), priority: priorityOf(s, rank), state, stateName: known?.name ?? null, position: known?.position ?? 0 }];
      });
    },

    // The stories of these identifiers (`sc-<n>`) as the board has them now, whoever owns them; one that Shortcut does
    // not find is left out. An archived story counts as canceled. `team` is the story's workflow. One request per
    // story. Read-only.
    async lookup(identifiers: string[]): Promise<ShortcutFound[]> {
      const ids = identifiers.flatMap((x) => /^sc-(\d+)$/i.exec(x)?.[1] ?? []);
      if (!ids.length) return [];
      const [{ id: me }, states] = await Promise.all([member(), workflowStates()]);
      const out: ShortcutFound[] = [];
      for (const id of ids) {
        const s = await orNull(call<Story>("GET", `stories/${id}`));
        const known = s?.workflow_state_id === undefined ? undefined : states.get(s.workflow_state_id);
        if (!s || !known) continue;
        out.push({ ref: String(s.id), identifier: `sc-${s.id}`, team: String(known.workflow), column: known.name, type: s.archived ? "canceled" : (known.state ?? "canceled"), mine: (s.owner_ids ?? []).includes(me) });
      }
      return out;
    },

    // The columns of a workflow (a story's `team` of lookup), in board order.
    async columns(workflow: string): Promise<ShortcutColumn[]> {
      return [...(await workflowStates())]
        .filter(([, st]) => String(st.workflow) === workflow)
        .toSorted((a, b) => a[1].position - b[1].position)
        .map(([id, st]) => ({ ref: String(id), name: st.name, type: st.state ?? "canceled" }));
    },

    // Moves a story to a column (refs of lookup and columns). The only write to Shortcut in this module.
    async move(ref: string, column: string): Promise<void> {
      await call<unknown>("PUT", `stories/${ref}`, { workflow_state_id: Number(column) });
    },

    // The story or epic of a pasted URL; null for another URL or when Shortcut finds nothing.
    async resolveUrl(url: string): Promise<Resolved | null> {
      const ref = parseShortcutUrl(url);
      if (!ref) return null;
      if (ref.kind === "story") {
        const s = await orNull(call<Story>("GET", `stories/${ref.id}`));
        return s && { kind: "issue", ...ticket(s), ...parents(s) };
      }
      const e = await orNull(call<Epic>("GET", `epics/${ref.id}`));
      const stories = e && (await orNull(call<Story[]>("GET", `epics/${ref.id}/stories?includes_description=false`)));
      if (!e || !stories) return null;
      return { kind: "project", name: e.name, url: e.app_url, identifier: `sc-epic-${e.id}`, issues: stories.map(ticket) };
    },
  };
}
