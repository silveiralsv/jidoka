"use client";
// The client parts of the chats: the composer (its text and quotes live in CitationProvider, so the work order page's
// two composers, the side panel's and the phone's, are one), the citation of goal.md / plan.md and of chat messages,
// the scroll to the last message and the "New chat" form. Desktop (md+): selecting text inside one `article[data-doc]`
// or one `[data-chat-message]` opens a popover near it. Phone: the selection becomes the composer's quote chip by
// itself, replacing the previous one that was not sent. `canEdit` false (a visitor who may not write): the composer is
// read only, the popover shows the excerpt and the "only the owner" line, Novo chat is disabled.
import { MessageCirclePlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { sendChatMessage, startChat } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { QuoteChip } from "@/components/quote-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { Quote } from "@/lib/chats";
import { addQuote, preview, quoteOf, removeQuote } from "@/lib/citation";
import { cn } from "@/lib/utils";

// A server action that could not be reached is the error "network".
export const call = <R,>(p: () => Promise<R>): Promise<R | { error: "network" }> => p().catch(() => ({ error: "network" as const }));

// `chat`: the chat the composer sends to, and how its agent is called ("Planner"); null when the work order has none.
// `canEdit`: whether this visitor may send (lib/auth mayWrite).
type Citation = {
  chat: { id: string; agent: string } | null;
  canEdit: boolean;
  quotes: Quote[];
  setQuotes: (f: (q: Quote[]) => Quote[]) => void;
  auto: Quote | null; // the phone's quote of the current selection
  setAuto: (q: Quote | null) => void;
  text: string;
  setText: (f: (t: string) => string) => void;
};
const Ctx = createContext<Citation | null>(null);
const useCitation = () => useContext(Ctx)!;

export function CitationProvider({ chat, canEdit, children }: { chat: Citation["chat"]; canEdit: boolean; children: React.ReactNode }) {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [auto, setAuto] = useState<Quote | null>(null);
  const [text, setText] = useState("");
  return <Ctx.Provider value={{ chat, canEdit, quotes, setQuotes, auto, setAuto, text, setText }}>{children}</Ctx.Provider>;
}

// Enter sends, Shift+Enter breaks the line. Each lib error has its line; the composer is disabled while it sends.
export function Composer({ className }: { className?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const { chat, canEdit, quotes, setQuotes, auto, setAuto, text, setText } = useCitation();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!chat) return null;
  const locked = canEdit ? undefined : t("chats.error.forbidden");
  const all = auto ? addQuote(quotes, auto) : quotes;
  const chips = [
    ...quotes.map((q, i) => ({ q, remove: () => setQuotes((l) => removeQuote(l, i)) })),
    ...(auto && all.length > quotes.length ? [{ q: auto, remove: () => setAuto(null) }] : []),
  ];

  const send = () => {
    if (!canEdit || pending || (!text.trim() && !all.length)) return;
    start(async () => {
      const r = await call(() => sendChatMessage({ id: chat.id, text, quotes: all }));
      if ("error" in r) return setError(r.error);
      setError(null);
      setText(() => "");
      setQuotes(() => []);
      setAuto(null);
      router.refresh();
    });
  };

  return (
    <form
      className={cn("flex flex-col gap-2.5 rounded-xl border border-foreground bg-background p-3", className)}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {chips.map(({ q, remove }, i) => (
        <QuoteChip key={i} q={q} t={t} onRemove={remove} />
      ))}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2.5">
        <textarea
          value={text}
          onChange={(e) => setText(() => e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          disabled={pending}
          readOnly={!canEdit}
          title={locked}
          rows={1}
          aria-label={t("chats.composer.label", { agent: chat.agent })}
          placeholder={locked ?? t("chats.composer.placeholder", { agent: chat.agent })}
          className="field-sizing-content max-h-40 min-h-6 min-w-0 flex-1 basis-40 resize-none bg-transparent text-base leading-6 outline-none placeholder:text-[#A1A1A1] disabled:opacity-60 md:basis-full md:text-sm md:leading-5"
        />
        <span className="hidden min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground md:block">
          {all.length ? t(all.length === 1 ? "chats.composer.quotes.one" : "chats.composer.quotes.other", { n: all.length }) : t("chats.composer.hint")}
        </span>
        <Button type="submit" disabled={pending || !canEdit} title={locked} className="h-[34px] shrink-0 rounded-full px-3.5 md:h-[30px] md:rounded-sm md:px-3 md:text-[13px]">
          {t(pending ? "chats.composer.sending" : "chats.composer.send")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {t(`chats.error.${error}`)}
        </p>
      )}
    </form>
  );
}

// The quote of the current selection, when it is inside one `article[data-doc]` or one `[data-chat-message]` (and
// touches none of its quote chips), and its range. A selection across two of them, or out of one, quotes nothing.
function readSelection(sections: { slug: string; title: string }[]) {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const el = (common instanceof Element ? common : common.parentElement)?.closest("article[data-doc],[data-chat-message]");
  if (!el) return null;
  let quote: Quote | null;
  if (el.hasAttribute("data-chat-message")) {
    if ([...el.querySelectorAll("[data-quote-chip]")].some((c) => range.intersectsNode(c))) return null;
    quote = quoteOf({ file: "chat", text: sel.toString(), sections: [], before: [] });
  } else {
    const start = range.startContainer;
    const before = [...el.querySelectorAll("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]")]
      .filter((h) => h.contains(start) || h.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING)
      .map((h) => h.id);
    quote = quoteOf({ file: el.getAttribute("data-doc") ?? "", text: sel.toString(), sections, before });
  }
  return quote && { quote, range: range.cloneRange() };
}

const HIGHLIGHT = "citation";

// The citation of the document and of the chat messages on the page; one per page. `sections`: the slug and the title
// of each heading of the document ([] without one).
export function CitationLayer({ sections }: { sections: { slug: string; title: string }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const { chat, canEdit, setQuotes, setAuto, setText } = useCitation();
  const [open, setOpen] = useState<{ quote: Quote; range: Range } | null>(null);
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(null);
    setReply("");
    setError(null);
  }, []);

  useEffect(() => {
    const desktop = matchMedia("(min-width: 768px)");
    const inside = (n: EventTarget | null) => n instanceof Node && !!box.current?.contains(n);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Desktop: a selection made with the mouse or the keyboard opens the popover.
    const pick = (e: Event) => {
      if (!desktop.matches || inside(e.target) || inside(document.activeElement)) return;
      if (e instanceof KeyboardEvent && !e.shiftKey && e.key !== "Shift") return;
      setTimeout(() => {
        const hit = readSelection(sections);
        if (hit) {
          setOpen(hit);
          setReply("");
          setError(null);
        }
      });
    };
    const onSelection = () => {
      if (desktop.matches) {
        // A collapsed selection closes it, unless the person is typing in it.
        if (document.getSelection()?.isCollapsed && !inside(document.activeElement)) close();
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        const hit = readSelection(sections);
        if (hit && canEdit) setAuto(hit.quote);
      }, 300);
    };
    const onDown = (e: MouseEvent) => {
      if (!inside(e.target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!box.current) return;
      if (e.key === "Escape") close();
      // The popover is the next stop of Tab.
      else if (e.key === "Tab" && !e.shiftKey && !inside(document.activeElement)) {
        const target = input.current ?? box.current.querySelector<HTMLElement>("button");
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }
    };
    document.addEventListener("mouseup", pick);
    document.addEventListener("keyup", pick);
    document.addEventListener("selectionchange", onSelection);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mouseup", pick);
      document.removeEventListener("keyup", pick);
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [sections, close, setAuto, canEdit]);

  // Below the selection when it fits, else above it, else below; never past the window's sides. The selection keeps
  // its color while the popover's input has the focus.
  useLayoutEffect(() => {
    const el = box.current;
    if (!open || !el) return;
    const place = () => {
      const r = open.range.getBoundingClientRect();
      const [h, w] = [el.offsetHeight, el.offsetWidth];
      const below = r.bottom + 8;
      const above = r.top - 8 - h;
      el.style.top = `${below + h <= innerHeight - 8 || above < 8 ? below : above}px`;
      el.style.left = `${Math.min(Math.max(8, r.left), innerWidth - w - 8)}px`;
    };
    place();
    const mark = typeof Highlight === "function" && CSS.highlights;
    if (mark) mark.set(HIGHLIGHT, new Highlight(open.range));
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => {
      if (mark) mark.delete(HIGHLIGHT);
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  }, [open]);

  if (!open) return null;
  const done = () => {
    document.getSelection()?.removeAllRanges();
    close();
  };
  const send = () => {
    const text = reply.trim();
    if (!chat || !canEdit || !text || pending) return;
    start(async () => {
      const r = await call(() => sendChatMessage({ id: chat.id, text, quotes: [open.quote] }));
      if ("error" in r) return setError(r.error);
      done();
      router.refresh();
    });
  };
  const add = () => {
    const text = reply.trim();
    setQuotes((l) => addQuote(l, open.quote));
    if (text) setText((x) => (x.trim() ? `${x}\n${text}` : text));
    done();
  };

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t("citation.label")}
      // Tab out of it closes it (focus that just drops, as when the input is disabled, does not).
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
      }}
      style={{ top: -9999, left: -9999 }}
      className="fixed z-30 flex w-[400px] max-w-[calc(100vw-16px)] flex-col gap-2.5 rounded-xl border bg-background px-3.5 pt-3.5 pb-3 shadow-[0_10px_30px_#00000024]"
    >
      <p className="line-clamp-3 border-l-2 border-[#A1A1A1] pl-2.5 text-[13px] leading-[18px] text-muted-foreground">{preview(open.quote)}</p>
      {!canEdit ? (
        <p className="text-sm leading-5 text-muted-foreground">{t("chats.error.forbidden")}</p>
      ) : chat ? (
        <form
          className="flex items-center gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input
            ref={input}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            disabled={pending}
            aria-label={t("citation.reply", { agent: chat.agent })}
            placeholder={t("citation.reply", { agent: chat.agent })}
            className="h-6 min-w-0 flex-1 bg-transparent text-sm leading-5 outline-none placeholder:text-[#A1A1A1] disabled:opacity-60"
          />
          <button
            type="button"
            onClick={add}
            disabled={pending}
            aria-label={t("citation.add")}
            title={t("citation.add")}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-600 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <MessageCirclePlusIcon className="size-[18px]" />
          </button>
        </form>
      ) : (
        <p className="text-sm leading-5 text-muted-foreground">{t("citation.noSession")}</p>
      )}
      {error && (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {t(`chats.error.${error}`)}
        </p>
      )}
    </div>
  );
}

// Keeps the last message in view: on mount, and when a message comes while the person is at the end. The scroll box is
// the nearest `[data-scroll]` (the side panel), else the window.
export function ScrollToEnd({ count }: { count: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const near = useRef(true);
  useEffect(() => {
    const box = ref.current?.closest<HTMLElement>("[data-scroll]") ?? null;
    const target = box ?? window;
    const onScroll = () => {
      const el = box ?? document.documentElement;
      near.current = el.scrollHeight - (box ? box.scrollTop : scrollY) - (box ? box.clientHeight : innerHeight) < 160;
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!near.current) return;
    const box = ref.current?.closest<HTMLElement>("[data-scroll]");
    if (box) box.scrollTop = box.scrollHeight;
    else scrollTo({ top: document.documentElement.scrollHeight });
  }, [count]);
  return <div ref={ref} aria-hidden />;
}

const MODELS = ["opus", "sonnet", "haiku"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const DEFAULT = "default";

// "Novo chat": account, a repo of that account, title and first message; model and effort optional. Opens the chat.
// `account`: the one picked first (the Chats page's client filter), else the first.
export function NewChat({
  accounts,
  account: initial,
  repos,
  canEdit,
}: {
  accounts: string[];
  account?: string;
  repos: { repo: string; account: string | null }[];
  canEdit: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState(initial ?? accounts[0] ?? "");
  const mine = repos.filter((r) => r.account === account || r.account === null).map((r) => r.repo);
  const [repo, setRepo] = useState(mine[0] ?? "");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [model, setModel] = useState(DEFAULT);
  const [effort, setEffort] = useState(DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      const r = await call(() =>
        startChat({ account, repo, title, text, model: model === DEFAULT ? "" : model, effort: effort === DEFAULT ? "" : effort }),
      );
      if ("error" in r) return setError(r.error);
      setOpen(false);
      router.push(`/chats/${encodeURIComponent(r.id)}`);
    });

  const select = (label: string, value: string, set: (v: string) => void, options: { value: string; label: string }[]) => (
    <label className="flex flex-col gap-1.5 text-xs leading-4 font-medium text-muted-foreground">
      {label}
      <Select items={options} value={value} onValueChange={(v) => set(String(v))} disabled={pending}>
        <SelectTrigger className="h-9 w-full rounded-md bg-background px-3 font-normal text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
  const field = "flex flex-col gap-1.5 text-xs leading-4 font-medium text-muted-foreground";

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        disabled={!canEdit}
        render={<Button title={canEdit ? undefined : t("chats.error.forbidden")} className="h-[34px] rounded-full px-3.5 md:rounded-sm" />}
      >
        {t("chats.new.button")}
      </SheetTrigger>
      <SheetContent className="w-full gap-0 overflow-y-auto data-[side=right]:w-full sm:data-[side=right]:max-w-md">
        <SheetHeader className="p-5 pb-2">
          <SheetTitle>{t("chats.new.title")}</SheetTitle>
          <SheetDescription>{t("chats.new.description")}</SheetDescription>
        </SheetHeader>
        <form
          className="flex flex-col gap-4 p-5 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {select(
            t("chats.new.account"),
            account,
            (v) => {
              setAccount(v);
              setRepo(repos.find((r) => r.account === v || r.account === null)?.repo ?? "");
            },
            accounts.map((a) => ({ value: a, label: a })),
          )}
          {mine.length ? (
            select(t("chats.new.repo"), repo, setRepo, mine.map((r) => ({ value: r, label: r.split("/").at(-1) ?? r })))
          ) : (
            <p className="text-[13px] leading-5 text-muted-foreground">{t("chats.new.noRepos")}</p>
          )}
          <label className={field}>
            {t("chats.new.chatTitle")}
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} disabled={pending} className="h-9 font-normal text-foreground" />
          </label>
          <label className={field}>
            {t("chats.new.message")}
            <Textarea value={text} onChange={(e) => setText(e.target.value)} disabled={pending} className="max-h-60 min-h-24 font-normal text-foreground" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            {select(t("chats.new.model"), model, setModel, [{ value: DEFAULT, label: t("chats.new.default") }, ...MODELS.map((m) => ({ value: m, label: m }))])}
            {select(t("chats.new.effort"), effort, setEffort, [{ value: DEFAULT, label: t("chats.new.default") }, ...EFFORTS.map((m) => ({ value: m, label: m }))])}
          </div>
          {error && (
            <p role="alert" className="text-[13px] leading-5 text-destructive">
              {t(`chats.error.${error}`)}
            </p>
          )}
          <Button type="submit" disabled={pending || !repo} className="h-9">
            {t(pending ? "chats.new.opening" : "chats.new.open")}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
