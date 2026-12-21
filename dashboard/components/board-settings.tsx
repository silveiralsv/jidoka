"use client";
// Configurações per board (RF6, RF7; AC10): the form of one board (name, its two sources, its Claude accounts, auto
// intake, chats in parallel, the skill a PR runs; Salvar saves them), its token rows (each saved, changed or removed on
// its own; a token is only sent: a password field, emptied after each try, never shown back), its GitHub organizations
// and the folder of their checkouts (an org board: the repos found there, read only, and the Planner picks one per
// ticket), the repos an old board remembers per team or project (read only; Esquecer drops one), Excluir board with a
// confirm; the Novo board dialog
// (name, the token checked with its tracker before anything is created, the accounts); and the migration from the
// per-account configuration when there is no board. `canEdit` false (a visitor who may not write): every control is
// disabled.
import { XIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  checkBoardTokenAction,
  createBoardAction,
  deleteBoardAction,
  forgetRepoAction,
  migrateBoardsAction,
  removeBoardSourceAction,
  saveBoardAction,
  saveBoardSourceAction,
} from "@/app/actions";
import { call } from "@/components/chat-client";
import { useI18n } from "@/components/i18n-provider";
import { SourceBadge, trackerName } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { BoardView, SourceView } from "@/lib/board-settings";
import type { Skill } from "@/lib/client-settings";
import { cn } from "@/lib/utils";

type Result = { ok: true } | { error: string };
type Account = { name: string; weekFree: number | null; board: string | null }; // board: the name of the board it is in

const FIELD = "h-9 min-w-0 rounded-sm border bg-background px-3 text-sm leading-5 outline-none focus-visible:border-foreground disabled:opacity-60";
const LINK = "shrink-0 text-[13px] leading-4 font-medium whitespace-nowrap underline underline-offset-2 disabled:opacity-50";
const free = (n: number | null) => (n === null ? "–" : `${Math.round(n)}`);

// "Salvo", or the error in the board's words.
function Outcome({ result, ok }: { result: Result | null; ok?: string }) {
  const { t } = useI18n();
  if (!result) return null;
  if ("ok" in result) return <span className="text-xs leading-4 text-muted-foreground">{ok ?? t("settings.board.saved")}</span>;
  const own = `settings.board.error.${result.error}`;
  return (
    <span role="alert" className="text-xs leading-4 text-destructive">
      {t(own) === own ? t("settings.board.error.bad_input") : t(own)}
    </span>
  );
}

// One action at a time: it sends, keeps the result and refreshes the page after a success.
function useSend() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<Result | null>(null);
  const run = (send: () => Promise<Result>, then?: () => void) =>
    start(async () => {
      const r = await call(send);
      setResult(r);
      if (!("error" in r)) {
        then?.();
        router.refresh();
      }
    });
  return { pending, result, setResult, run };
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b py-5 md:flex-row md:gap-8">
      <div className="flex flex-col gap-1 md:w-[220px] md:shrink-0">
        <span className="text-sm leading-5 font-medium">{label}</span>
        <span className="text-xs leading-4 text-muted-foreground">{hint}</span>
      </div>
      <div className="flex min-w-0 grow flex-col gap-2.5">{children}</div>
    </div>
  );
}

// A board's token of one tracker: its workspace, last 4 and tasks, Trocar and Remover; or the dashed row that adds one.
function SourceRow({ board, source, canEdit }: { board: string; source: SourceView; canEdit: boolean }) {
  const { t } = useI18n();
  const save = useSend();
  const remove = useSend();
  const [editing, setEditing] = useState(false);
  const set = source.last4 !== null || source.workspace !== null;
  const name = trackerName(source.tracker);
  const problem = source.problem && t(`settings.linear.${source.problem}`);
  const form = (
    <form
      className="flex min-w-0 grow flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const token = String(new FormData(e.currentTarget).get("token") ?? "");
        e.currentTarget.reset();
        save.run(() => saveBoardSourceAction({ board, tracker: source.tracker, token }), () => setEditing(false));
      }}
    >
      <input
        name="token"
        type="password"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        placeholder={t("settings.board.sources.placeholder")}
        aria-label={t("settings.board.sources.add", { tracker: name })}
        disabled={!canEdit || save.pending}
        className={cn(FIELD, "h-8 grow font-mono text-[13px] md:max-w-[300px]")}
      />
      <Button type="submit" disabled={!canEdit || save.pending} className="h-8 rounded-sm px-3 text-[13px]">
        {t("settings.board.save")}
      </Button>
      <Button type="button" variant="ghost" disabled={save.pending} onClick={() => setEditing(false)} className="h-8 px-2 text-[13px]">
        {t("settings.board.create.cancel")}
      </Button>
    </form>
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn("flex min-w-0 flex-wrap items-center gap-3 rounded-md border px-3.5 py-3", !set && !editing && "border-dashed border-ring")}>
        <SourceBadge tracker={source.tracker} big />
        {editing ? (
          form
        ) : set ? (
          <>
            <div className="flex min-w-0 grow basis-0 flex-col gap-0.5">
              <span className="truncate text-sm leading-5 font-medium">
                {source.workspace ? t("settings.board.sources.workspace", { tracker: name, workspace: source.workspace }) : name}
              </span>
              <span className="truncate font-mono text-xs leading-4 text-muted-foreground">
                ••••••{source.last4 ?? ""}
                {source.tasks !== null && ` · ${t("settings.board.sources.tasks", { n: source.tasks })}`}
              </span>
            </div>
            <button type="button" disabled={!canEdit} onClick={() => setEditing(true)} className={LINK}>
              {t("settings.board.sources.change")}
            </button>
            <button
              type="button"
              disabled={!canEdit || remove.pending}
              onClick={() => remove.run(() => removeBoardSourceAction({ board, tracker: source.tracker }))}
              className={cn(LINK, "text-destructive")}
            >
              {t("settings.board.sources.remove")}
            </button>
          </>
        ) : (
          <>
            <span className="grow text-sm leading-5 text-muted-foreground">{t("settings.board.sources.add", { tracker: name })}</span>
            <button type="button" disabled={!canEdit} onClick={() => setEditing(true)} className="shrink-0 text-[13px] leading-4 font-medium disabled:opacity-50">
              + {t("settings.board.sources.paste")}
            </button>
          </>
        )}
      </div>
      {problem && <span className="text-xs leading-4 text-[#B45309]">{problem}</span>}
      <Outcome result={save.result} />
      <Outcome result={remove.result} />
    </div>
  );
}

export function BoardForm({ board, accounts: all, skills, canEdit }: { board: BoardView; accounts: Account[]; skills: Skill[]; canEdit: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const save = useSend();
  const del = useSend();
  const forget = useSend();
  const [name, setName] = useState(board.name);
  const [accounts, setAccounts] = useState(board.accounts.map((a) => a.name));
  const [autoIntake, setAutoIntake] = useState(board.autoIntake);
  const [accountFailover, setAccountFailover] = useState(board.accountFailover);
  const [moveBoard, setMoveBoard] = useState(board.moveBoard);
  const [maxParallel, setMaxParallel] = useState(board.maxParallel);
  const [onPrOpen, setOnPrOpen] = useState(board.onPrOpen);
  const [orgs, setOrgs] = useState(board.orgs);
  const [org, setOrg] = useState(""); // the add field
  const [home, setHome] = useState(board.home ?? "");
  const [confirm, setConfirm] = useState(false);
  const week = (n: string) => all.find((a) => a.name === n)?.weekFree ?? null;
  const addable = all.filter((a) => a.board === null && !accounts.includes(a.name));
  // A saved skill that is not installed any more stays in the list, so the select still shows it.
  const names = [...new Set([...skills.map((s) => s.name), ...(board.onPrOpen ? [board.onPrOpen] : [])])];
  const items = [{ value: null as string | null, label: t("settings.onPrOpen.none") }, ...names.map((n) => ({ value: n as string | null, label: `/${n}` }))];
  const changed = {
    ...(name.trim() !== board.name ? { name: name.trim() } : {}),
    ...(accounts.join() !== board.accounts.map((a) => a.name).join() ? { accounts } : {}),
    ...(autoIntake !== board.autoIntake ? { autoIntake } : {}),
    ...(accountFailover !== board.accountFailover ? { accountFailover } : {}),
    ...(moveBoard !== board.moveBoard ? { moveBoard } : {}),
    ...(maxParallel !== board.maxParallel ? { maxParallel } : {}),
    ...(onPrOpen !== board.onPrOpen ? { onPrOpen } : {}),
    ...(orgs.join() !== board.orgs.join() ? { orgs } : {}),
    ...((home.trim() || null) !== board.home ? { home: home.trim() || null } : {}),
  };
  const addOrg = () => {
    const name = org.trim();
    if (name && !orgs.some((o) => o.toLowerCase() === name.toLowerCase())) setOrgs([...orgs, name]);
    setOrg("");
  };
  const dirty = Object.keys(changed).length > 0;
  const off = !canEdit || save.pending;
  const repos = Object.entries(board.repos);

  return (
    <div className="flex w-full max-w-[880px] min-w-0 flex-col">
      <Row label={t("settings.board.name.label")} hint={t("settings.board.name.hint")}>
        <input value={name} onChange={(e) => setName(e.target.value)} disabled={off} aria-label={t("settings.board.name.label")} className={cn(FIELD, "w-full md:max-w-[320px]")} />
      </Row>
      <Row label={t("settings.board.sources.label")} hint={t("settings.board.sources.hint")}>
        {board.sources.map((s) => (
          <SourceRow key={s.tracker} board={board.id} source={s} canEdit={canEdit} />
        ))}
      </Row>
      <Row label={t("settings.board.accounts.label")} hint={t("settings.board.accounts.hint")}>
        <div className="flex flex-wrap items-center gap-2">
          {accounts.map((a) => (
            <span key={a} className="flex h-[30px] items-center gap-2 rounded-sm border bg-muted pr-2 pl-2.5 text-xs leading-4">
              <span className="font-mono">{a}</span>
              <span className="text-muted-foreground">{t("settings.board.accounts.free", { n: free(week(a)) })}</span>
              <button
                type="button"
                disabled={off || accounts.length === 1}
                onClick={() => setAccounts(accounts.filter((x) => x !== a))}
                aria-label={`${t("settings.board.sources.remove")} ${a}`}
                className="text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
          {addable.length > 0 && (
            <select
              value=""
              disabled={off}
              onChange={(e) => e.target.value && setAccounts([...accounts, e.target.value])}
              aria-label={t("settings.board.accounts.add")}
              className="h-[30px] rounded-sm border bg-background px-2.5 text-[13px] leading-4 text-muted-foreground"
            >
              <option value="">{t("settings.board.accounts.add")}</option>
              {addable.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name} · {t("settings.board.accounts.free", { n: free(a.weekFree) })}
                </option>
              ))}
            </select>
          )}
        </div>
        <p className="text-xs leading-[18px] text-neutral-700">{t("settings.board.accounts.rule")}</p>
      </Row>
      <Row label={t("settings.board.autoIntake.label")} hint={t("settings.board.autoIntake.hint")}>
        <div className="flex items-start gap-3">
          <Switch checked={autoIntake} disabled={off} aria-label={t("settings.board.autoIntake.label")} onCheckedChange={(v) => setAutoIntake(v)} className="mt-0.5 data-[size=default]:h-5 data-[size=default]:w-9" />
          <span className="text-[13px] leading-5 text-neutral-700">{t(autoIntake ? "settings.board.autoIntake.on" : "settings.board.autoIntake.off")}</span>
        </div>
      </Row>
      <Row label={t("settings.board.accountFailover.label")} hint={t("settings.board.accountFailover.hint")}>
        <div className="flex items-start gap-3">
          <Switch checked={accountFailover} disabled={off} aria-label={t("settings.board.accountFailover.label")} onCheckedChange={(v) => setAccountFailover(v)} className="mt-0.5 data-[size=default]:h-5 data-[size=default]:w-9" />
          <span className="text-[13px] leading-5 text-neutral-700">{t(accountFailover ? "settings.board.accountFailover.on" : "settings.board.accountFailover.off")}</span>
        </div>
      </Row>
      <Row label={t("settings.board.moveBoard.label")} hint={t("settings.board.moveBoard.hint")}>
        <div className="flex items-start gap-3">
          <Switch checked={moveBoard} disabled={off} aria-label={t("settings.board.moveBoard.label")} onCheckedChange={(v) => setMoveBoard(v)} className="mt-0.5 data-[size=default]:h-5 data-[size=default]:w-9" />
          <span className="text-[13px] leading-5 text-neutral-700">{t(moveBoard ? "settings.board.moveBoard.on" : "settings.board.moveBoard.off")}</span>
        </div>
      </Row>
      <Row label={t("settings.board.maxParallel.label")} hint={t("settings.board.maxParallel.hint")}>
        <div className="flex h-8 w-fit items-center rounded-sm border">
          <button type="button" disabled={off || maxParallel <= 1} onClick={() => setMaxParallel(maxParallel - 1)} aria-label="−" className="w-8 text-base text-muted-foreground disabled:opacity-40">
            −
          </button>
          <span className="flex h-[30px] w-10 items-center justify-center border-x font-mono text-sm" aria-live="polite">
            {maxParallel}
          </span>
          <button type="button" disabled={off || maxParallel >= 10} onClick={() => setMaxParallel(maxParallel + 1)} aria-label="+" className="w-8 text-base text-muted-foreground disabled:opacity-40">
            +
          </button>
        </div>
      </Row>
      <Row label={t("settings.board.onPrOpen.label")} hint={t("settings.board.onPrOpen.hint")}>
        <Select items={items} value={onPrOpen} onValueChange={(v) => setOnPrOpen((v as string | null) ?? null)} disabled={off}>
          <SelectTrigger
            aria-label={t("settings.board.onPrOpen.label")}
            className={cn("h-9 w-full max-w-[320px] rounded-sm px-3 text-[13px]", onPrOpen === null ? "text-muted-foreground" : "font-mono text-foreground")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="w-64">
            {items.map((i) => (
              <SelectItem key={i.value ?? ""} value={i.value} className={cn("text-[13px]", i.value !== null && "font-mono")}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs leading-4 text-muted-foreground">{t("settings.board.onPrOpen.note")}</span>
      </Row>
      <Row label={t("settings.board.org.label")} hint={t("settings.board.org.hint")}>
        <div className="flex flex-wrap items-center gap-2">
          {orgs.map((o) => (
            <span key={o} className="flex h-[30px] items-center gap-2 rounded-sm border bg-muted pr-2 pl-2.5 font-mono text-xs leading-4">
              {o}
              <button
                type="button"
                disabled={off}
                onClick={() => setOrgs(orgs.filter((x) => x !== o))}
                aria-label={t("settings.board.org.remove", { org: o })}
                className="text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
          <input
            value={org}
            onChange={(e) => setOrg(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              addOrg();
            }}
            onBlur={addOrg}
            disabled={off}
            placeholder={t("settings.board.org.add")}
            aria-label={t("settings.board.org.add")}
            autoComplete="off"
            spellCheck={false}
            className="h-[30px] w-[200px] rounded-sm border border-dashed bg-background px-2.5 font-mono text-[13px] leading-4 outline-none placeholder:font-sans focus-visible:border-foreground disabled:opacity-60"
          />
        </div>
        <p className="text-xs leading-[18px] text-neutral-700">{t("settings.board.org.note")}</p>
      </Row>
      <Row label={t("settings.board.home.label")} hint={t("settings.board.home.hint")}>
        <input
          value={home}
          onChange={(e) => setHome(e.target.value)}
          disabled={off}
          placeholder={t("settings.board.home.placeholder")}
          aria-label={t("settings.board.home.label")}
          autoComplete="off"
          spellCheck={false}
          className={cn(FIELD, "w-full font-mono md:max-w-[320px]")}
        />
      </Row>
      {board.home && (
        <Row label={t("settings.board.found.label")} hint={t("settings.board.found.hint")}>
          {board.found.length ? (
            <ul className="flex flex-col">
              {board.found.map((r) => (
                <li key={r.path} className="flex min-h-8 items-center gap-3 py-1 font-mono text-[13px] leading-4 md:py-0">
                  <span className="flex min-w-0 grow flex-col gap-0.5 md:flex-row md:items-center md:gap-3">
                    <span className="truncate md:w-28 md:shrink-0">{r.name}</span>
                    <span className="truncate text-xs text-muted-foreground md:text-[13px]" title={r.path}>
                      {r.path}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{r.org}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col gap-1 rounded-md border border-dashed px-4 py-3.5">
              <span className="text-sm leading-5 font-medium">{t("settings.board.found.empty")}</span>
              <span className="text-[13px] leading-5 text-muted-foreground">
                {/* The folder and the organizations in the code font: the text's placeholders are marked, then filled. */}
                {t("settings.board.found.emptyHint", { home: "\u0000home\u0000", orgs: "\u0000orgs\u0000" })
                  .split("\u0000")
                  .map((part, i) =>
                    i % 2 ? (
                      <span key={i} className="font-mono">
                        {part === "home" ? board.home : board.orgs.join(", ") || "—"}
                      </span>
                    ) : (
                      part
                    ),
                  )}
              </span>
            </div>
          )}
          <p className="text-xs leading-[18px] text-neutral-700">{t("settings.board.found.planner")}</p>
        </Row>
      )}
      {/* An old board (no folder of repos) keeps the repos it remembers per team or project. */}
      {!board.home && (repos.length > 0 || board.defaultRepos.length > 0) && (
        <Row label={t("settings.board.memory.label")} hint={t("settings.board.memory.hint")}>
          {repos.length > 0 && (
            <ul className="flex flex-col">
              {repos.map(([key, path]) => (
                <li key={key} className="flex min-h-8 items-center gap-3 text-[13px] leading-4">
                  <span className="w-28 shrink-0 truncate font-mono text-muted-foreground">{key}</span>
                  <span className="min-w-0 grow truncate font-mono" title={path}>
                    {path.split("/").at(-1)}
                  </span>
                  <button type="button" disabled={!canEdit || forget.pending} onClick={() => forget.run(() => forgetRepoAction({ id: board.id, key }))} className={cn(LINK, "text-muted-foreground")}>
                    {t("settings.board.memory.forget")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {board.defaultRepos.length > 0 && (
            <span className="text-xs leading-4 text-muted-foreground">{t("settings.board.memory.defaults", { repos: board.defaultRepos.map((r) => r.split("/").at(-1)).join(", ") })}</span>
          )}
          <Outcome result={forget.result} />
        </Row>
      )}
      <div className="flex flex-col gap-3 pt-5 md:flex-row md:items-center md:justify-between">
        {confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] leading-5">{t("settings.board.deleteConfirm", { name: board.name })}</span>
            <Button
              variant="destructive"
              disabled={!canEdit || del.pending}
              onClick={() => del.run(() => deleteBoardAction({ id: board.id }), () => router.push("/settings"))}
              className="h-8 rounded-sm px-3 text-[13px]"
            >
              {t("settings.board.delete")}
            </Button>
            <Button variant="ghost" disabled={del.pending} onClick={() => setConfirm(false)} className="h-8 px-2 text-[13px]">
              {t("settings.board.create.cancel")}
            </Button>
            <Outcome result={del.result} />
          </div>
        ) : (
          <button type="button" disabled={!canEdit} onClick={() => setConfirm(true)} className="w-fit text-[13px] leading-4 font-medium text-destructive disabled:opacity-50">
            {t("settings.board.delete")}
          </button>
        )}
        <div className="flex flex-wrap items-center gap-3 md:justify-end">
          <Outcome result={save.result} />
          {!board.home && <span className="text-xs leading-4 text-muted-foreground">{t("settings.board.noRepos")}</span>}
          <Button disabled={off || !dirty || !name.trim()} onClick={() => save.run(() => saveBoardAction({ id: board.id, ...changed }))} className="h-[34px] rounded-sm px-4 text-[13px]">
            {t("settings.board.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}

type Found = { workspace: string; tasks: number | null } | { error: string } | null;

// "+ Novo board" and its dialog: 1 the name, 2 a token (checked with its tracker as soon as it is pasted; the board is
// created only with a token the tracker took, or with none), 3 the accounts. `open`: opened by the link (?new=1).
export function NewBoard({ accounts, canEdit, open: first = false }: { accounts: Account[]; canEdit: boolean; open?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(first);
  const [name, setName] = useState("");
  const [tracker, setTracker] = useState<"linear" | "shortcut">("linear");
  const [token, setToken] = useState("");
  const [found, setFound] = useState<Found>(null);
  const [checking, setChecking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const seq = useRef(0); // the newest check; an older answer is dropped

  // A pasted or typed token is checked once typing stops; the answer of an older token is dropped.
  useEffect(() => {
    const n = ++seq.current;
    if (!token.trim()) return;
    const id = setTimeout(async () => {
      setChecking(true);
      const r = await call(() => checkBoardTokenAction({ tracker, token }));
      if (n !== seq.current) return;
      setChecking(false);
      setFound("error" in r ? { error: r.error } : { workspace: r.workspace, tasks: r.tasks });
    }, 400);
    return () => clearTimeout(id);
  }, [token, tracker]);

  const close = () => {
    setOpen(false);
    if (first) router.replace(pathname);
  };
  const ok = found && !("error" in found) ? found : null;
  const creatable = canEdit && !!name.trim() && picked.length > 0 && (!token.trim() || !!ok) && !checking;
  const submit = () =>
    start(async () => {
      setError(null);
      const r = await call(() => createBoardAction({ name, accounts: picked, ...(token.trim() ? { tracker, token } : {}) }));
      if ("error" in r) return setError(r.error);
      setOpen(false);
      router.push(`/settings?board=${encodeURIComponent(r.id)}`);
      router.refresh();
    });
  const step = (n: number, label: string) => (
    <span className="flex items-baseline gap-3 text-sm leading-5 font-medium">
      <span className="font-mono text-[13px] text-muted-foreground">{n}</span>
      {label}
    </span>
  );

  return (
    <>
      <button type="button" disabled={!canEdit} onClick={() => setOpen(true)} className="flex items-center pb-[11px] text-sm leading-5 font-medium whitespace-nowrap disabled:opacity-50">
        + {t("settings.board.new")}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0a0a73] p-3"
          onClick={(e) => e.target === e.currentTarget && close()}
          onKeyDown={(e) => e.key === "Escape" && close()}
        >
          <div role="dialog" aria-modal aria-labelledby="new-board" className="flex max-h-[calc(100svh-24px)] w-[560px] max-w-full flex-col gap-5 overflow-y-auto rounded-[14px] bg-background p-5 shadow-xl md:p-10 md:pt-8">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1.5">
                <h2 id="new-board" className="text-[22px] leading-7 font-semibold tracking-[-0.02em]">
                  {t("settings.board.create.title")}
                </h2>
                <p className="text-sm leading-5 text-muted-foreground">{t("settings.board.create.hint")}</p>
              </div>
              <button type="button" onClick={close} aria-label={t("settings.board.create.cancel")} className="-m-1 p-1 text-muted-foreground hover:text-foreground">
                <XIcon className="size-4" />
              </button>
            </div>
            <label className="flex flex-col gap-2">
              {step(1, t("settings.board.create.name"))}
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus disabled={pending} className={cn(FIELD, "h-10")} />
            </label>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                {step(2, t("settings.board.create.source"))}
                <div className="flex rounded-md bg-muted p-0.5" role="radiogroup" aria-label={t("settings.board.create.source")}>
                  {(["linear", "shortcut"] as const).map((x) => (
                    <button
                      key={x}
                      type="button"
                      role="radio"
                      aria-checked={tracker === x}
                      onClick={() => {
                        setTracker(x);
                        setFound(null);
                      }}
                      className={cn("h-7 rounded-[5px] px-2.5 text-[13px] leading-4 text-muted-foreground", tracker === x && "bg-background font-medium text-foreground shadow-xs")}
                    >
                      {trackerName(x)}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="password"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setFound(null);
                  setChecking(false);
                }}
                autoComplete="off"
                spellCheck={false}
                disabled={pending}
                placeholder={t("settings.board.sources.placeholder")}
                aria-label={t("settings.board.sources.add", { tracker: trackerName(tracker) })}
                className={cn(FIELD, "h-10 font-mono text-[13px]", token && "border-foreground")}
              />
              {checking && <p className="text-xs leading-4 text-muted-foreground">{t("settings.board.create.checking")}</p>}
              {ok && (
                <div className="flex items-center gap-3 rounded-md border border-success/40 bg-success/8 px-3.5 py-3">
                  <svg aria-hidden viewBox="0 0 14 14" className="size-5 shrink-0">
                    <circle cx="7" cy="7" r="6.25" fill="#16A34A" />
                    <path d="M4.2 7.2l1.9 1.9 3.7-4" fill="none" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm leading-5 font-medium">{t("settings.board.create.found", { workspace: ok.workspace, tracker: trackerName(tracker) })}</span>
                    {ok.tasks !== null && <span className="text-[13px] leading-4 text-neutral-700">{t("settings.board.create.tasks", { n: ok.tasks })}</span>}
                  </div>
                </div>
              )}
              {found && "error" in found && <Outcome result={found} />}
            </div>
            <div className="flex flex-col gap-2">
              {step(3, t("settings.board.create.accounts"))}
              <ul className="flex flex-col rounded-md border">
                {accounts.map((a) => (
                  <li key={a.name} className="border-t first:border-t-0">
                    <label className={cn("flex h-12 items-center gap-3 px-3.5", a.board ? "cursor-default opacity-60" : "cursor-pointer")}>
                      <input
                        type="checkbox"
                        checked={picked.includes(a.name)}
                        disabled={!!a.board || pending}
                        onChange={(e) => setPicked(e.target.checked ? [...picked, a.name] : picked.filter((x) => x !== a.name))}
                        className="size-4 accent-primary"
                      />
                      <span className="grow font-mono text-sm">{a.name}</span>
                      <span className="text-right text-xs leading-4 text-muted-foreground">
                        {t("settings.board.create.week", { n: free(a.weekFree) })}
                        {a.board && ` · ${t("settings.board.accounts.taken", { board: a.board })}`}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-[13px] leading-5 text-muted-foreground">{t("settings.board.create.defaults")}</p>
            {error && <Outcome result={{ error }} />}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={close} disabled={pending} className="h-10 rounded-md px-4">
                {t("settings.board.create.cancel")}
              </Button>
              <Button onClick={submit} disabled={!creatable || pending} className="h-10 rounded-md px-4">
                {ok?.tasks != null ? t("settings.board.create.submitTasks", { n: ok.tasks }) : t("settings.board.create.submit")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// No board yet: create them from what each account has today (lib/board-migrate.ts).
export function MigrateBoards({ canEdit }: { canEdit: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ created: number } | { error: string } | null>(null);
  const run = () =>
    start(async () => {
      const r = await call(() => migrateBoardsAction());
      setResult("error" in r ? { error: r.error } : { created: r.created.length });
      if (!("error" in r)) router.refresh();
    });
  return (
    <section className="flex max-w-[640px] flex-col gap-3 rounded-lg border p-5">
      <h2 className="text-base leading-6 font-semibold">{t("settings.board.migrate.title")}</h2>
      <p className="text-sm leading-5 text-muted-foreground">{t("settings.board.migrate.hint")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!canEdit || pending} onClick={run} className="h-9 rounded-sm px-4 text-[13px]">
          {t("settings.board.migrate.action")}
        </Button>
        {result && "created" in result && <span className="text-xs leading-4 text-muted-foreground">{t("settings.board.migrate.done", { n: result.created })}</span>}
        {result && "error" in result && <Outcome result={result} />}
      </div>
    </section>
  );
}
