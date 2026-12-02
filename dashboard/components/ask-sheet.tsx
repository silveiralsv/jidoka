"use client";
// The side panel of a CTO ask (full screen below md): the ask, its links, its why, what the CTO is doing, the
// conversation about it (the whole CTO tab behind a button), and the reply box; an answered ask shows its answer
// instead of the reply box. Closing it removes ?ask from the URL.
import { CheckIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import { sendToCto } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { useSetQuery } from "@/components/query-controls";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { getAsk } from "@/lib/data";
import { cn } from "@/lib/utils";

type Ask = NonNullable<Awaited<ReturnType<typeof getAsk>>>;
// From the asks file: the position of the ask, a <where> that is not a link, the prefix of the replies to it.
type Item = { n: number; total: number; where: string | null; prefix: string } | null;
type T = ReturnType<typeof useI18n>["t"];

const CHIPS = ["approved", "notYet", "explain"] as const;
const SITES: Record<string, string> = { circleci: "CircleCI", github: "GitHub", linear: "Linear" };

// "https://app.circleci.com/..." -> "CircleCI"; an unknown host stays as it is.
const site = (url: string) => {
  const host = /^https?:\/\/([^/:?#]+)/.exec(url)?.[1] ?? url;
  return SITES[host.split(".").at(-2) ?? ""] ?? host.replace(/^www\./, "");
};
// Whitespace-free text: the screen wraps long lines.
const flat = (s: string) => s.replace(/\s+/g, "");
// The text after `prefix`, compared without whitespace; null when the text does not start with it.
function after(text: string, prefix: string) {
  const want = flat(prefix);
  let i = 0;
  for (let k = 0; k < want.length; i++) {
    if (i >= text.length) return null;
    if (/\s/.test(text[i])) continue;
    if (text[i] !== want[k++]) return null;
  }
  return text.slice(i).trim();
}
// The text after the last ": " of a reply.
// ponytail: an answered ask's item is gone, so a reply to it ("Re: <id> · <kind> · <what>: <answer>") loses its prefix
// at the last ": ", and an answer with ": " in it loses its start. Upgrade: the item text in the answered Log line.
const lastColon = (text: string) => /^[\s\S]*:\s+([\s\S]+)$/.exec(text)?.[1].trim() ?? null;
// The conversation entries of the whole CTO tab the panel shows: the last ones.
const LAST = 8;

// A translated text whose {name} placeholders become the given nodes.
function Rich({ text, parts }: { text: string; parts: Record<string, React.ReactNode> }) {
  return <>{text.split(/\{(\w+)\}/).map((p, i) => (i % 2 ? <Fragment key={i}>{parts[p]}</Fragment> : p))}</>;
}

const Mono = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("font-mono text-foreground", className)}>{children}</span>
);

export function AskSheet({ askRef, ask, item, canSend, login }: { askRef: string; ask: Ask | null; item: Item; canSend: boolean; login: string | null }) {
  const { t } = useI18n();
  const setQuery = useSetQuery();
  const [open, setOpen] = useState(true);
  return (
    <Sheet open={open} onOpenChange={setOpen} onOpenChangeComplete={(o) => !o && setQuery({ ask: null }, true)}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:md:w-[520px] max-md:border-l-0"
      >
        {ask ? (
          <AskBody askRef={askRef} ask={ask} item={item} canSend={canSend} login={login} />
        ) : (
          <>
            <div className="flex items-center justify-between border-b px-4 pt-5 pb-4 md:px-6">
              <SheetTitle className="text-lg leading-6 font-semibold">{t("ask.title")}</SheetTitle>
              <Close t={t} />
            </div>
            <p className="px-4 py-5 text-sm text-muted-foreground md:px-6">{t("ask.gone")}</p>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Close({ t }: { t: T }) {
  return (
    <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label={t("ask.close")} className="-mr-1.5 text-muted-foreground" />}>
      <XIcon />
    </SheetClose>
  );
}

function AskBody({ askRef, ask, item, canSend, login }: { askRef: string; ask: Ask; item: Item; canSend: boolean; login: string | null }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The text just sent, shown until the screen shows one more echo of it than when it was sent.
  const [pending, setPending] = useState<{ text: string; at: Date; seen: number } | null>(null);
  const [sending, startSending] = useTransition();
  const [tab, setTab] = useState(false); // the whole CTO tab is shown below the conversation about this ask
  const box = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const atEnd = useRef(false); // the body is scrolled to (near) its end

  const echoes = (text: string) => ask.conversation.filter((e) => e.role === "you" && flat(e.text).endsWith(flat(text))).length;
  const shown = pending && echoes(pending.text) <= pending.seen ? pending : null;
  const toBottom = () => requestAnimationFrame(() => body.current?.scrollTo({ top: body.current.scrollHeight }));
  // The panel opens at the top. After a send, and while the user stays at the end, new talk scrolls into view.
  useEffect(() => {
    if (atEnd.current) toBottom();
  }, [ask]);

  const send = () =>
    startSending(async () => {
      const text = draft.trim();
      try {
        const r = await sendToCto({ ref: askRef, at: ask.ask.at?.toISOString() ?? null, ask: ask.ask.text, text });
        if ("error" in r) return setError(r.error);
        setError(null);
        setDraft("");
        setPending({ text, at: new Date(), seen: echoes(text) });
        atEnd.current = true; // follow the answer, even before the body can scroll
        toBottom();
        router.refresh();
      } catch {
        setError("network");
      }
    });

  // The ask's own link (its <where>, or the PR it is) is the main button, first.
  const { where } = ask.links;
  const links = [
    ...(where ? [{ href: where, long: t("ask.links.where", { site: site(where) }), short: site(where) }] : []),
    ...(["project", "ticket", "pr"] as const).flatMap((k) => {
      const href = ask.links[k];
      return href ? [{ href, long: t(`ask.links.${k}`), short: t(`ask.linksShort.${k}`) }] : [];
    }),
  ]
    .map((l) => ({ ...l, main: l.href === ask.ask.url }))
    .sort((a, b) => Number(b.main) - Number(a.main));

  const id = /:(a\d+)$/.exec(askRef)?.[1];
  // A reply to this ask shows only its answer: the text after the item's prefix, or, for a reply with this ask's id
  // whose item text changed or is gone (answered), after its last ": ". Null for any other message.
  const answerOf = (text: string) =>
    (item ? after(text, item.prefix) : null) ?? (id && text.startsWith(`Re: ${id} ·`) ? lastColon(text) : null);
  const talk = (entries: Ask["conversation"]) =>
    entries.map((e, i) => {
      if (e.role === "cto")
        return (
          <div key={i} className="rounded-lg bg-muted px-3.5 py-3 font-mono text-xs leading-[18px] whitespace-pre-wrap text-neutral-800 wrap-anywhere">
            {e.text}
          </div>
        );
      const answer = answerOf(e.text);
      return answer === null ? <Mine key={i} text={e.text} /> : <Mine key={i} text={answer} caption={t("ask.viaHc")} />;
    });
  const answered = ask.status === "answered";
  const why = (["why", "recommendation", "after"] as const).filter((k) => ask[k]);

  const label = "text-xs leading-tight font-semibold tracking-[0.04em] text-muted-foreground uppercase";
  return (
    <>
      <div className="flex flex-col gap-2.5 border-b px-4 pt-5 pb-4 md:px-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {answered ? (
              <Badge className="bg-muted text-muted-foreground">{t("log.stage.answered")}</Badge>
            ) : (
              <Badge className="bg-destructive text-background">{t("log.stage.needs_you")}</Badge>
            )}
            {ask.ask.kind && <Badge variant="outline">{ask.ask.kind}</Badge>}
            {item && !answered && <span className="text-[13px] leading-4 text-muted-foreground">{t("ask.position", { n: item.n, total: item.total })}</span>}
          </div>
          <Close t={t} />
        </div>
        <SheetTitle className="text-lg leading-6 font-semibold tracking-[-0.01em] wrap-anywhere">{ask.ask.text}</SheetTitle>
        {item?.where && <p className="text-[13px] leading-4 text-muted-foreground wrap-anywhere">{t("ask.where", { where: item.where })}</p>}
        <p className="text-[13px] leading-4 text-muted-foreground">
          <span className="font-medium text-foreground">{ask.cto ?? "—"}</span>
          {" · "}
          {ask.ctoAddress ? (
            <>
              CTO <span className="font-mono">{ask.ctoAddress}</span>
            </>
          ) : (
            t("ask.notLive")
          )}
          {ask.ask.at && ` · ${t("ask.requested", { time: fmt.time(ask.ask.at) })}${answered ? "" : ` · ${fmt.ago(ask.ask.at)}`}`}
        </p>
        {links.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {links.map((l) => (
              <a
                key={l.href + l.long}
                href={l.href}
                target="_blank"
                rel="noreferrer"
                // cn: buttonVariants alone keeps the base border-transparent next to the outline's border-border.
                className={cn(buttonVariants({ variant: l.main ? "default" : "outline" }), "h-9 px-3 text-[13px] md:h-8")}
              >
                <span className="md:hidden">{l.short} ↗</span>
                <span className="max-md:hidden">{l.long} ↗</span>
              </a>
            ))}
          </div>
        )}
      </div>

      <div
        ref={body}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4 md:px-6"
      >
        {ask.answer && (
          <div className="flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm leading-5">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            <p className="wrap-anywhere">
              <span className="font-semibold">{ask.answer.at ? t("ask.answeredAt", { time: fmt.time(ask.answer.at) }) : t("ask.answeredNoTime")}</span>{" "}
              {ask.answer.text}
            </p>
          </div>
        )}

        {why.length > 0 && (
          <div className="flex flex-col gap-2.5 rounded-lg bg-muted px-4 py-3.5">
            {why.map((k) => (
              <div key={k} className="flex flex-col gap-1">
                <h3 className={label}>{t(`ask.${k}`)}</h3>
                <p className={cn("text-[15px] leading-[22px] wrap-anywhere", k === "recommendation" && "font-semibold")}>{ask[k]}</p>
              </div>
            ))}
          </div>
        )}

        {ask.herdr.msg && <p className="text-xs leading-tight text-muted-foreground wrap-anywhere">{t("ask.ctoNow", { msg: ask.herdr.msg })}</p>}

        <section className="flex flex-col gap-2">
          <h3 className={label}>
            {ask.thread ? (
              t("ask.thread")
            ) : (
              <>
                {t("ask.conversation")}
                {ask.ctoAddress && ` · ${t("ask.fromTab", { address: ask.ctoAddress })}`}
              </>
            )}
          </h3>
          {(ask.thread ?? ask.conversation).length === 0 && !shown && (
            <p className="text-[13px] text-muted-foreground">
              {!ask.ctoAddress ? t("ask.noCto") : ask.thread ? t("ask.noThread") : t("ask.noConversation")}
            </p>
          )}
          {talk(ask.thread ?? ask.conversation.slice(-LAST))}
          {shown && <Mine text={shown.text} caption={t("ask.sent", { time: fmt.time(shown.at) })} />}
          {ask.herdr.state === "working" && (
            <div className="flex items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-[13px] leading-4 text-muted-foreground">
              <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 animate-spin" aria-hidden>
                <circle cx="8" cy="8" r="6" fill="none" stroke="var(--border)" strokeWidth="2" />
                <path d="M8 2A6 6 0 0 1 14 8" fill="none" stroke="var(--warning)" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span>
                <Rich text={t("ask.working")} parts={{ state: <span className="font-mono">working</span> }} />
              </span>
            </div>
          )}
          {ask.thread && ask.ctoAddress && (
            <Button variant="ghost" aria-expanded={tab} onClick={() => setTab(!tab)} className="self-start text-[13px] leading-4">
              {t("ask.showTab")}
              <ChevronRightIcon className={cn("size-3.5 text-muted-foreground transition-transform", tab && "rotate-90")} aria-hidden />
            </Button>
          )}
        </section>

        {ask.thread && ask.ctoAddress && tab && (
          <section className="flex flex-col gap-2">
            <h3 className={label}>
              {t("ask.conversation")} · {t("ask.fromTab", { address: ask.ctoAddress })}
            </h3>
            {ask.conversation.length === 0 && <p className="text-[13px] text-muted-foreground">{t("ask.noConversation")}</p>}
            {talk(ask.conversation.slice(-LAST))}
          </section>
        )}
      </div>

      <div className="flex flex-col gap-2.5 border-t bg-primary-foreground px-4 pt-4 pb-5 md:px-6">
        {answered ? (
          <p className="text-center text-[13px] leading-4 text-muted-foreground">{t("ask.answeredFooter")}</p>
        ) : canSend ? (
          <form
            className="contents"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim() && !sending) send();
            }}
          >
            <div className="flex gap-1.5 overflow-x-auto">
              {CHIPS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setDraft(t(`ask.chips.${k}`));
                    box.current?.focus();
                  }}
                  className="shrink-0 rounded-full border bg-background px-3 py-1.5 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted md:px-2.5 md:py-1 md:text-xs"
                >
                  {t(`ask.chips.${k}`)}
                </button>
              ))}
            </div>
            <Textarea
              ref={box}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={t("ask.placeholder")}
              aria-label={t("ask.placeholder")}
              className="max-h-48 min-h-14 resize-none rounded-md bg-background px-3 py-2.5 md:min-h-[88px]"
            />
            {error && (
              <p role="alert" className="text-[13px] text-destructive">
                {t(`ask.error.${error}`)}
              </p>
            )}
            <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
              {ask.ctoAddress && (
                <p className="text-xs leading-tight text-muted-foreground">
                  <Rich text={t("ask.hint")} parts={{ address: <Mono>{ask.ctoAddress}</Mono>, hc: <Mono>hc send</Mono> }} />
                </p>
              )}
              <Button type="submit" disabled={sending || !ask.ctoAddress || !draft.trim()} className="h-10 shrink-0 px-4 md:ml-auto md:h-9">
                {t("ask.send")} ↵
              </Button>
            </div>
          </form>
        ) : (
          <>
            <div className="flex gap-2.5 rounded-lg border bg-background px-3.5 py-3 text-[13px] leading-[19px]">
              <svg width="16" height="16" viewBox="0 0 16 16" className="mt-px shrink-0" aria-hidden>
                <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
                <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.3" />
              </svg>
              <p>
                <span className="font-medium">{t("ask.readOnly.title")}</span>{" "}
                <span className="text-muted-foreground">{t("ask.readOnly.body")}</span>
                {login && (
                  <span className="text-muted-foreground">
                    {" "}
                    <Rich text={t("ask.readOnly.login")} parts={{ login: <Mono className="text-xs">{login}</Mono> }} />
                  </span>
                )}
              </p>
            </div>
            <p className="text-xs leading-tight text-muted-foreground">
              <Rich
                text={t("ask.readOnly.hint")}
                parts={{ header: <Mono>Tailscale-User-Login</Mono>, serve: <Mono>tailscale serve</Mono>, env: <Mono>JIDOKA_DASHBOARD_OWNER</Mono> }}
              />
            </p>
          </>
        )}
      </div>
    </>
  );
}

// A message to the CTO, on the right.
function Mine({ text, caption }: { text: string; caption?: string }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="max-w-[min(360px,85%)] rounded-t-xl rounded-br-[4px] rounded-bl-xl bg-primary px-3 py-2 text-[13px] leading-[19px] whitespace-pre-wrap text-primary-foreground wrap-anywhere">
        {text}
      </div>
      {caption && <span className="text-[11px] leading-[14px] text-muted-foreground">{caption}</span>}
    </div>
  );
}
