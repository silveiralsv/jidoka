// The Linear GraphQL API with a personal API key: the key's user, its notifications, its unstarted issues, every open
// or recently done issue assigned to it, the issue or project behind a pasted URL, a ticket and the columns of its
// team's board as they are now. The queries and header rules are the verified ones of the P12 linear-contract.md
// (myTasks' filter aside, see qMyTasks). One write: `move`, a ticket to a column of its board (runner/board.ts); every
// other call is read-only. Nothing logs, and no error carries the token.

const API = "https://api.linear.app/graphql";

const Q_VIEWER = `query Viewer { viewer { id name displayName email organization { id name urlKey } } }`;
const Q_NOTIFICATIONS = `query Notifications($first: Int!, $after: String) {
  notifications(first: $first, after: $after, orderBy: createdAt) {
    nodes {
      __typename id type category createdAt readAt archivedAt snoozedUntilAt
      actor { id name }
      botActor { name }
      externalUserActor { name }
      ... on IssueNotification { issue { id identifier title url } comment { id body url } parentComment { id body } }
      ... on ProjectNotification { project { id name url } comment { id body } projectUpdate { id body url } }
      ... on InitiativeNotification { initiative { id name url } comment { id body } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_MY_TODO = `query MyTodo($first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt,
    filter: { assignee: { isMe: { eq: true } }, state: { type: { eq: "unstarted" } } }) {
    nodes { id identifier title url priority createdAt updatedAt state { name type } team { key } project { name } parent { identifier } }
    pageInfo { hasNextPage endCursor }
  }
}`;
// Every issue assigned to the key's user in an open state, or completed on or after `doneSince` (an ISO time, written
// into the query so no variable type is assumed). Not in the verified contract: the `or`, `in` and `updatedAt: { gte }`
// filters (Linear's documented filtering); an unknown field would answer bad_query.
const qMyTasks = (doneSince: string) => `query MyTasks($first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt,
    filter: { assignee: { isMe: { eq: true } }, or: [
      { state: { type: { in: ["triage", "backlog", "unstarted", "started"] } } },
      { state: { type: { eq: "completed" } }, updatedAt: { gte: ${JSON.stringify(doneSince)} } }
    ] }) {
    nodes { id identifier title url priority updatedAt state { name type position } team { key } project { name } parent { identifier } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_ISSUE = `query IssueByIdentifier($id: String!) { issue(id: $id) { id identifier title url state { name type } team { key } project { name } parent { identifier } } }`;
const Q_PROJECT = `query ProjectByRef($id: String!, $first: Int!, $after: String) {
  project(id: $id) { id name url slugId
    issues(first: $first, after: $after) { nodes { id identifier title state { name type } } pageInfo { hasNextPage endCursor } } }
}`;

export type LinearErrorKind = "auth" | "rate_limited" | "bad_query" | "network" | "api";

export class LinearError extends Error {
  kind: LinearErrorKind;
  retryAfter: number | null; // seconds, from Retry-After
  constructor(kind: LinearErrorKind, message: string, retryAfter: number | null = null) {
    super(message);
    this.name = "LinearError";
    this.kind = kind;
    this.retryAfter = retryAfter;
  }
}

export type Viewer = { id: string; name: string; email: string; workspace: { name: string; urlKey: string } };
export type Notification = {
  id: string;
  type: string; // a free string: never a closed set
  category: string;
  createdAt: Date;
  read: boolean;
  actor: string | null;
  kind: "issue" | "project" | "initiative" | "other";
  ref: string | null; // the issue identifier, or the project or initiative name
  title: string | null;
  url: string | null;
  comment: string | null; // at most 280 characters, then …
};
// `priority`: Linear's own, 1 urgent, 2 high, 3 medium, 4 low; null for "no priority" (Linear's 0).
export type TodoIssue = { id: string; identifier: string; title: string; url: string; team: string; project: string | null; parent: string | null; updatedAt: Date; priority: number | null };
// `position`: where the state's column stands among its team's columns of the same type.
export type LinearTask = Omit<TodoIssue, "updatedAt"> & { state: "backlog" | "todo" | "started" | "done"; stateName: string; position: number; updatedAt: Date };
// A column of a team's board, in board order (lib/board-columns.ts): `ref` is the state's id.
export type LinearColumn = { ref: string; name: string; type: "backlog" | "todo" | "started" | "done" | "canceled" };
// A ticket as the board has it now, whoever owns it: `ref` is the issue's id, `mine` whether the key's user owns it.
export type LinearFound = { ref: string; identifier: string; team: string; column: string; type: LinearColumn["type"]; mine: boolean };
export type LinearRef = { kind: "issue"; workspace: string; identifier: string } | { kind: "project"; workspace: string; segment: string };
export type Resolved =
  | { kind: "issue"; identifier: string; title: string; url: string; team: string; project: string | null; parent: string | null }
  | { kind: "project"; id: string; name: string; url: string; issues: { identifier: string; title: string; stateType: string }[] };

type Named = { name: string } | null;
type Page<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type NotificationNode = {
  __typename: string;
  id: string;
  type: string;
  category: string;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  snoozedUntilAt: string | null;
  actor: Named;
  botActor: Named;
  externalUserActor: Named;
  issue?: { identifier: string; title: string; url: string } | null;
  project?: { name: string; url: string } | null;
  initiative?: { name: string; url: string } | null;
  comment?: { body: string } | null;
  projectUpdate?: { body: string } | null;
};
type IssueNode = { id: string; identifier: string; title: string; url: string; updatedAt: string; priority?: number | null; team: { key: string }; project: Named; parent: { identifier: string } | null };
type TaskNode = IssueNode & { state: { name: string; type: string; position?: number } };

// The task state of a Linear state type; canceled and duplicate are none.
const STATE: Record<string, LinearTask["state"]> = { triage: "backlog", backlog: "backlog", unstarted: "todo", started: "started", completed: "done" };
const DAY = 86_400_000;
// A column's type: the task states, and canceled (duplicate too) for a ticket the board closed without doing it.
const columnType = (type: string): LinearColumn["type"] => (Object.hasOwn(STATE, type) ? STATE[type] : "canceled");
const TYPE_RANK = ["triage", "backlog", "unstarted", "started", "completed", "canceled", "duplicate"];
// `ACM-12` -> its team key and number; null for another shape.
const parts = (identifier: string) => {
  const m = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(identifier);
  return m ? { team: m[1].toUpperCase(), number: Number(m[2]) } : null;
};

const COMMENT_MAX = 280;
// Cut at the last word boundary within 280 characters (a hard cut for one long word), then …
function cut(text: string): string {
  if (text.length <= COMMENT_MAX) return text;
  const head = text.slice(0, COMMENT_MAX + 1);
  return `${head.match(/^([\s\S]*\S)\s/)?.[1] ?? head.slice(0, COMMENT_MAX)}…`;
}

function notification(n: NotificationNode): Notification {
  const target =
    n.__typename === "IssueNotification" && n.issue
      ? { kind: "issue" as const, ref: n.issue.identifier, title: n.issue.title, url: n.issue.url }
      : n.__typename === "ProjectNotification" && n.project
        ? { kind: "project" as const, ref: n.project.name, title: n.project.name, url: n.project.url }
        : n.__typename === "InitiativeNotification" && n.initiative
          ? { kind: "initiative" as const, ref: n.initiative.name, title: n.initiative.name, url: n.initiative.url }
          : { kind: "other" as const, ref: null, title: null, url: null };
  const comment = target.kind === "other" ? null : (n.comment?.body ?? n.projectUpdate?.body ?? null);
  return {
    id: n.id,
    type: n.type,
    category: n.category,
    createdAt: new Date(n.createdAt),
    read: !!n.readAt,
    // actor is null for integrations and the system
    actor: n.actor?.name ?? n.botActor?.name ?? n.externalUserActor?.name ?? null,
    ...target,
    comment: comment === null ? null : cut(comment),
  };
}

// Only the parsed form of a Linear issue or project URL (https, host exactly linear.app); null for anything else.
export function parseLinearUrl(text: string): LinearRef | null {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.host !== "linear.app") return null;
  const [workspace, kind, id = ""] = u.pathname.split("/").slice(1);
  if (!workspace) return null;
  if (kind === "issue" && /^[A-Za-z0-9]+-\d+$/.test(id)) return { kind, workspace, identifier: id };
  if (kind === "project" && id) return { kind, workspace, segment: id };
  return null;
}

export function createLinear(o: { token: string; fetch?: typeof fetch; now?: () => number }) {
  const { token, now = Date.now } = o;
  const mask = (text: string) => (token ? text.replaceAll(token, "***") : text);

  async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    let res: Response;
    try {
      // A personal API key goes bare: `Bearer` is for OAuth tokens.
      res = await (o.fetch ?? fetch)(API, {
        method: "POST",
        headers: { Authorization: token, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new LinearError("network", mask(`Linear request failed: ${e instanceof Error ? e.message : String(e)}`));
    }
    const body = (await res.json().catch(() => null)) as { data?: T | null; errors?: { message?: string; extensions?: { code?: string } }[] } | null;
    const errors = Array.isArray(body?.errors) ? body.errors : [];
    const codes = errors.map((e) => e?.extensions?.code);
    const message = mask(`Linear: ${errors[0]?.message ?? `HTTP ${res.status}`}`);
    const retry = res.headers.get("retry-after")?.trim();

    if (res.status === 401 || codes.includes("AUTHENTICATION_ERROR")) throw new LinearError("auth", message);
    if (res.status === 429 || codes.includes("RATELIMITED"))
      throw new LinearError("rate_limited", message, retry && /^\d+$/.test(retry) ? Number(retry) : null);
    if (res.status === 400 || codes.includes("GRAPHQL_VALIDATION_FAILED")) throw new LinearError("bad_query", message);
    // HTTP 200 can carry errors next to data (a partial success): the data wins.
    if (!res.ok || body?.data == null) throw new LinearError("api", message);
    return body.data;
  }

  // Inside resolveUrl only: Linear may answer a missing issue or an unknown project ref with HTTP 400 instead of 200 + errors.
  const orNull = <T>(p: Promise<T>) =>
    p.catch((e) => {
      if (e instanceof LinearError && (e.kind === "api" || e.kind === "bad_query")) return null;
      throw e;
    });

  // Every page of a query of my issues: one request per page of 50, at most 5 pages, so one call stays bounded.
  async function myIssues<T>(query: string): Promise<T[]> {
    const out: T[] = [];
    let after: string | null = null;
    for (let page = 0; page < 5; page++) {
      const { issues }: { issues: Page<T> } = await gql(query, { first: 50, after });
      out.push(...issues.nodes);
      if (!issues.pageInfo.hasNextPage) break;
      after = issues.pageInfo.endCursor;
    }
    return out;
  }

  const issue = (i: IssueNode): TodoIssue => ({
    id: i.id,
    identifier: i.identifier,
    title: i.title,
    url: i.url,
    team: i.team.key,
    project: i.project?.name ?? null,
    parent: i.parent?.identifier ?? null,
    updatedAt: new Date(i.updatedAt),
    priority: i.priority && i.priority >= 1 && i.priority <= 4 ? i.priority : null,
  });

  return {
    async viewer(): Promise<Viewer> {
      const { viewer: v } = await gql<{ viewer: { id: string; name: string; email: string; organization: { name: string; urlKey: string } } }>(Q_VIEWER);
      return { id: v.id, name: v.name, email: v.email, workspace: { name: v.organization.name, urlKey: v.organization.urlKey } };
    },

    // Newest first, one request of 1..100. Archived ones and ones snoozed into the future are left out.
    async notifications({ limit = 50 }: { limit?: number } = {}): Promise<Notification[]> {
      const first = Math.min(100, Math.max(1, Math.trunc(limit) || 1));
      const { notifications } = await gql<{ notifications: Page<NotificationNode> }>(Q_NOTIFICATIONS, { first, after: null });
      const now = Date.now();
      return notifications.nodes
        .filter((n) => !n.archivedAt && !(n.snoozedUntilAt && Date.parse(n.snoozedUntilAt) > now))
        .map(notification);
    },

    // The unstarted issues assigned to the key's user. At most 5 pages of 50.
    async myTodo(): Promise<TodoIssue[]> {
      return (await myIssues<IssueNode>(Q_MY_TODO)).map(issue);
    },

    // Every issue assigned to the key's user (RF1): triage and backlog are backlog, unstarted todo, started started,
    // completed done when updated on or after `doneSince` (default 14 days before now); canceled and duplicate never,
    // archived never (Linear leaves them out). In the API's order. At most 5 pages of 50. Read-only.
    async myTasks({ doneSince = new Date(now() - 14 * DAY) }: { doneSince?: Date } = {}): Promise<LinearTask[]> {
      return (await myIssues<TaskNode>(qMyTasks(doneSince.toISOString()))).flatMap((i) => {
        const state = Object.hasOwn(STATE, i.state.type) ? STATE[i.state.type] : null;
        if (!state || (state === "done" && Date.parse(i.updatedAt) < doneSince.getTime())) return [];
        return [{ ...issue(i), state, stateName: i.state.name, position: i.state.position ?? 0 }];
      });
    },

    // The tickets of these identifiers as the board has them now, whoever owns them; one that Linear does not find (another
    // workspace, deleted) is left out. One request per 40 identifiers. Read-only.
    async lookup(identifiers: string[]): Promise<LinearFound[]> {
      const asked = identifiers.flatMap((id) => parts(id) ?? []);
      const out: LinearFound[] = [];
      for (let i = 0; i < asked.length; i += 40) {
        const query = `query Lookup { ${asked
          .slice(i, i + 40)
          .map((p, n) => `i${n}: issues(filter: { team: { key: { eq: ${JSON.stringify(p.team)} } }, number: { eq: ${p.number} } }) { nodes { id identifier team { key } state { name type } assignee { isMe } } }`)
          .join(" ")} }`;
        type N = { id: string; identifier: string; team: { key: string }; state: { name: string; type: string }; assignee: { isMe: boolean } | null };
        const data = await gql<Record<string, { nodes: N[] }>>(query);
        for (const { nodes } of Object.values(data))
          for (const n of nodes) out.push({ ref: n.id, identifier: n.identifier, team: n.team.key, column: n.state.name, type: columnType(n.state.type), mine: n.assignee?.isMe === true });
      }
      return out;
    },

    // The columns of a team's board, in board order: by type (backlog, todo, started, done, canceled), then by position.
    async columns(team: string): Promise<LinearColumn[]> {
      type S = { id: string; name: string; type: string; position: number };
      const { teams } = await gql<{ teams: { nodes: { states: { nodes: S[] } }[] } }>(`query Columns($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { states { nodes { id name type position } } } } }`, { key: team });
      return (teams.nodes[0]?.states.nodes ?? [])
        .toSorted((a, b) => TYPE_RANK.indexOf(a.type) - TYPE_RANK.indexOf(b.type) || a.position - b.position)
        .map((c) => ({ ref: c.id, name: c.name, type: columnType(c.type) }));
    },

    // Moves a ticket to a column (refs of lookup and columns). The only write to Linear in this module.
    async move(ref: string, column: string): Promise<void> {
      const { issueUpdate } = await gql<{ issueUpdate: { success: boolean } }>(`mutation Move($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }`, { id: ref, stateId: column });
      if (!issueUpdate.success) throw new LinearError("api", "Linear: the ticket did not move");
    },

    // The issue or project of a pasted URL; null for another URL or when Linear finds nothing.
    async resolveUrl(url: string): Promise<Resolved | null> {
      const ref = parseLinearUrl(url);
      if (!ref) return null;
      if (ref.kind === "issue") {
        const i = (await orNull(gql<{ issue: Omit<IssueNode, "updatedAt"> | null }>(Q_ISSUE, { id: ref.identifier })))?.issue;
        if (!i) return null;
        return { kind: "issue", identifier: i.identifier, title: i.title, url: i.url, team: i.team.key, project: i.project?.name ?? null, parent: i.parent?.identifier ?? null };
      }
      // Not verified whether project(id:) takes the whole `<name>-<slugId>` segment: the trailing slugId first.
      for (const id of new Set([ref.segment.split("-").at(-1)!, ref.segment])) {
        // ponytail: one page of 250 issues; follow pageInfo if a project ever grows past it.
        type P = { id: string; name: string; url: string; issues: Page<{ identifier: string; title: string; state: { type: string } }> };
        const p = (await orNull(gql<{ project: P | null }>(Q_PROJECT, { id, first: 250, after: null })))?.project;
        if (p)
          return {
            kind: "project",
            id: p.id,
            name: p.name,
            url: p.url,
            issues: p.issues.nodes.map((i) => ({ identifier: i.identifier, title: i.title, stateType: i.state.type })),
          };
      }
      return null;
    },
  };
}
