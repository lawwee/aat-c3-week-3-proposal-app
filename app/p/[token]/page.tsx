import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ProposalView } from "@/app/proposals/proposal-view";
import { clientPath, loadSharedProposal } from "@/lib/share";

type Props = { params: Promise<{ token: string }> };

// Shared by the title and the page within one request.
const load = cache(loadSharedProposal);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const document = await load((await params).token);
  return {
    title: document?.title ?? "Not found",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

// Public: the token in the link is the only access check.
export default async function ClientPage({ params }: Props) {
  const { token } = await params;
  const document = await load(token);
  if (!document) notFound();

  return (
    <main className="page">
      <div className="title-row">
        <strong>Koya Talent</strong>
        <a href={`${clientPath(token)}/pdf`} className="button">Download PDF</a>
      </div>
      <ProposalView document={document} />
    </main>
  );
}
