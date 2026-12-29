import type { ReactNode } from "react";
import type { SectionKey } from "@/lib/prompt";
import { GAP_PATTERN, type ProposalDocument } from "@/lib/proposal";

// split() with a capturing pattern puts each gap at an odd position.
function Text({ children }: { children: string }) {
  return children.split(GAP_PATTERN).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

// Handles the two formats Claude is asked for: paragraphs and "- " bullets.
function Body({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const list = /^\s*[-*•]\s+/.test(line);
    const last = blocks.at(-1);
    if (!line.trim()) blocks.push({ list: false, lines: [] });
    else if (last?.lines.length && last.list === list) last.lines.push(line);
    else blocks.push({ list, lines: [line] });
  }
  return blocks
    .filter((block) => block.lines.length > 0)
    .map(({ list, lines }, i) =>
      list ? (
        <ul key={i}>{lines.map((line, j) => <li key={j}><Text>{line.replace(/^\s*[-*•]\s+/, "")}</Text></li>)}</ul>
      ) : (
        <p key={i}><Text>{lines.join("\n")}</Text></p>
      ),
    );
}

type Props = {
  document: ProposalDocument;
  controls?: (key: SectionKey) => ReactNode;
};

export function ProposalView({ document, controls }: Props) {
  return (
    <article className="panel document">
      <h2 className="document-title">{document.title}</h2>
      <p className="document-meta">Prepared by {document.preparedBy}{"\n"}Date: {document.date}</p>
      {document.sections.map(({ key, heading, level, text }) => {
        const Heading = level === 2 ? "h3" : "h4";
        return (
          <section key={heading}>
            <Heading>{heading}</Heading>
            <Body text={text} />
            {key && controls?.(key)}
          </section>
        );
      })}
    </article>
  );
}
