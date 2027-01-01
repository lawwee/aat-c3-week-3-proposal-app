import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { proposals } from "@/db/schema";
import { formatReference } from "./format";
import type { ApprovedSnapshot } from "./proposal";
import type { Status } from "./status";

const SHARED: Status[] = ["approved", "sending", "send_failed", "sent"];
export const isShared = (status: Status) => SHARED.includes(status);

// The reference keeps names unique when a company has several proposals, even
// from the same day.
const pdfName = (id: string, title: string, date: string) =>
  `${Array.from(title).slice(0, 100).join("").trim()} - ${date} - ${formatReference(id)}`;

export const clientPath = (token: string) => `/p/${token}`;

// The only way client routes read a proposal. Returns the approved document and
// a name for its PDF, or null if the client may not see it. Not cached, so a
// withdrawn approval takes effect immediately.
export async function loadSharedProposal(token: string): Promise<{ document: ApprovedSnapshot["document"]; pdfName: string } | null> {
  if (!z.guid().safeParse(token).success) return null;
  const [proposal] = await getDb()
    .select({ id: proposals.id, status: proposals.status, snapshot: proposals.approvedSnapshot })
    .from(proposals)
    .where(eq(proposals.shareToken, token));
  if (!proposal?.snapshot || !isShared(proposal.status)) return null;
  const { document, companyName } = proposal.snapshot;
  return { document, pdfName: pdfName(proposal.id, companyName ? `Proposal for ${companyName}` : document.title, document.date) };
}
