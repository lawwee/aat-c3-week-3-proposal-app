import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { proposals } from "@/db/schema";
import type { ApprovedSnapshot } from "./proposal";
import type { Status } from "./status";

const SHARED: Status[] = ["approved", "sending", "send_failed", "sent"];
export const isShared = (status: Status) => SHARED.includes(status);

export const clientPath = (token: string) => `/p/${token}`;

// The only way client routes read a proposal. Returns the approved document and
// nothing else, or null if the client may not see it. Not cached, so a withdrawn
// approval takes effect immediately.
export async function loadSharedProposal(token: string): Promise<ApprovedSnapshot["document"] | null> {
  if (!z.guid().safeParse(token).success) return null;
  const [proposal] = await getDb()
    .select({ status: proposals.status, snapshot: proposals.approvedSnapshot })
    .from(proposals)
    .where(eq(proposals.shareToken, token));
  return proposal?.snapshot && isShared(proposal.status) ? proposal.snapshot.document : null;
}
