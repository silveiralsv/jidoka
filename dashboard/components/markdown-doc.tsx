// A goal.md or plan.md, rendered from its markdown (Obsidian forms turned into GFM). Every heading of the file has the
// slug of sectionsOf() as its id, and the whole document sits in one element with data-doc="<file name>". No raw HTML.
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { obsidianToMarkdown, sectionsOf } from "@/lib/markdown";
import { cn } from "@/lib/utils";
import type { Doc } from "@/lib/work-orders";

const HEADING = [
  "",
  "mt-2 text-[22px] leading-7 font-semibold tracking-[-0.02em] text-foreground",
  "mt-8 text-xs leading-4 font-medium tracking-[0.06em] text-muted-foreground uppercase",
  "mt-6 text-[17px] leading-6 font-semibold text-foreground md:text-[18px]",
  "mt-5 text-[15px] leading-6 font-semibold text-foreground",
  "mt-4 text-sm leading-5 font-semibold text-foreground",
  "mt-4 text-sm leading-5 font-medium text-muted-foreground",
];

type HeadingProps = React.ComponentProps<"h1"> & ExtraProps;

function Heading({ node, children, slugs }: HeadingProps & { slugs: Map<number, string> }) {
  const Tag = (node?.tagName ?? "h6") as "h1";
  return (
    <Tag id={slugs.get(node?.position?.start.line ?? 0)} className={cn(HEADING[Number(Tag.slice(1))], "scroll-mt-4 first:mt-0")}>
      {children}
    </Tag>
  );
}

export function MarkdownDoc({ name, doc }: { name: string; doc: Doc }) {
  // The converted text keeps the file's lines, so a heading's line gives its section.
  const slugs = new Map(sectionsOf(doc.markdown).map((s) => [s.line, s.slug]));
  const heading = (props: HeadingProps) => <Heading {...props} slugs={slugs} />;
  const components: Components = {
    h1: heading,
    h2: heading,
    h3: heading,
    h4: heading,
    h5: heading,
    h6: heading,
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noreferrer" className="text-auto underline underline-offset-2">
        {children}
      </a>
    ),
    table: ({ children }) => (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm leading-5">{children}</table>
      </div>
    ),
    th: ({ children, style }) => (
      <th style={style} className="min-w-20 border-b py-2 pr-3 text-left align-bottom text-[13px] leading-4 font-medium text-muted-foreground">
        {children}
      </th>
    ),
    td: ({ children, style }) => (
      <td style={style} className="min-w-20 border-b py-2.5 pr-3 align-top">
        {children}
      </td>
    ),
  };

  return (
    <article
      data-doc={name}
      className={cn(
        "w-full max-w-[640px] min-w-0 space-y-2 text-[15px] leading-6 break-words text-neutral-800",
        "[&_blockquote]:space-y-1 [&_blockquote]:rounded-r-md [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:bg-muted/50 [&_blockquote]:py-2 [&_blockquote]:pr-3 [&_blockquote]:pl-4 [&_blockquote]:text-neutral-700",
        "[&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_li>ol]:mt-1 [&_li>ul]:mt-1",
        "[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-1 [&_input]:mr-1.5",
        "[&_:is(h1,h2,h3,h4,h5,h6)_a]:text-current [&_strong]:font-semibold [&_strong]:text-foreground [&_hr]:my-6 [&_hr]:border-border [&_img]:max-w-full",
        "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13px]",
        "[&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-[13px] [&_pre]:leading-5 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
      )}
    >
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {obsidianToMarkdown(doc.markdown)}
      </Markdown>
    </article>
  );
}
