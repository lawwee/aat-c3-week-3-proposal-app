import { desc, eq, max } from "drizzle-orm";
import { getDb } from "@/db";
import { events, proposals } from "@/db/schema";
import { latestAttempt } from "./delivery";
import { isClaimed, type Proposal } from "./section-store";

// A version is a short text that changes when a page has something new to show.
// Every change is logged as an event, so the newest event id covers most of it.
// Read the version before the data it describes. A change in between then causes
// one extra refresh instead of being missed.

export async function listVersion() {
  const [{ newest }] = await getDb().select({ newest: max(events.id) }).from(events);
  return String(newest);
}

export function proposalVersion(
  { status, generationStartedAt }: Pick<Proposal, "status" | "generationStartedAt">,
  history: Parameters<typeof latestAttempt>[0], // Newest first.
) {
  const unconfirmed = status === "sending" && latestAttempt(history)?.unconfirmed;
  return [history[0]?.id, status, isClaimed({ generationStartedAt }) && "claimed", unconfirmed && "unconfirmed"].join();
}

export async function loadProposalVersion(id: string) {
  const db = getDb();
  const [history, [proposal]] = await db.batch([
    db
      .select({ id: events.id, type: events.type, createdAt: events.createdAt })
      .from(events)
      .where(eq(events.proposalId, id))
      .orderBy(desc(events.id)),
    db
      .select({ status: proposals.status, generationStartedAt: proposals.generationStartedAt })
      .from(proposals)
      .where(eq(proposals.id, id)),
  ]);
  return proposal ? proposalVersion(proposal, history) : null;
}
