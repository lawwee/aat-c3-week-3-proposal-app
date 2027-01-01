import type { ReactNode } from "react";
import type { SectionKey } from "@/lib/prompt";
import { GAP_PATTERN, splitBlocks, type DetailKey, type ProposalDocument } from "@/lib/proposal";

// split() with a capturing pattern puts each gap at an odd position.
function Text({ children }: { children: string }) {
  return children.split(GAP_PATTERN).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

function Body({ text }: { text: string }) {
  return splitBlocks(text).map(({ list, lines }, i) =>
    list ? (
      <ul key={i}>{lines.map((line, j) => <li key={j}><Text>{line}</Text></li>)}</ul>
    ) : (
      <p key={i}><Text>{lines.join("\n")}</Text></p>
    ),
  );
}

type Props = {
  document: ProposalDocument;
  controls?: (key: SectionKey | DetailKey) => ReactNode;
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
