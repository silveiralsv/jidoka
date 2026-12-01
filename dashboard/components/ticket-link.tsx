// A ticket or PR id that opens its page in a new tab; plain text when there is no URL.
export function TicketLink({ id, url }: { id: string; url: string | null }) {
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="font-mono text-[13px] text-auto underline underline-offset-2">
      {id}
    </a>
  ) : (
    <span className="font-mono text-[13px]">{id}</span>
  );
}
