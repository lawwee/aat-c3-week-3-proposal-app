import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { events, proposals } from "@/db/schema";
import type { ApprovedSnapshot } from "./proposal";

// With no result after this long, the attempt cannot still be running: it is
// longer than maxDuration on the proposal page.
const SEND_CHECK_SECONDS = 240;

type Event = Pick<typeof events.$inferSelect, "id" | "type" | "createdAt">;

// The latest send attempt, and whether its outcome is unknown. `history` is
// newest first.
export function latestAttempt(history: Event[]) {
  const attempt = history.find(({ type }) => type === "send_started");
  if (!attempt) return null;
  const unconfirmed =
    Date.now() - attempt.createdAt.getTime() > SEND_CHECK_SECONDS * 1000 ||
    history.some(({ id, type }) => type === "send_unconfirmed" && id > attempt.id);
  return { id: attempt.id, unconfirmed };
}

// The conditions below are checked by the database when the row is updated.

export const isLatestAttempt = (proposalId: string, attemptId: number) =>
  sql`(select max(id) from ${events} where proposal_id = ${proposalId} and type = 'send_started') = ${attemptId}`;

// The same rule as latestAttempt.
export const isUnconfirmed = (proposalId: string, attemptId: number) =>
  sql`(${isLatestAttempt(proposalId, attemptId)} and exists (
    select 1 from ${events} as attempt
    where attempt.id = ${attemptId} and (
      attempt.created_at < now() - make_interval(secs => ${SEND_CHECK_SECONDS})
      or exists (
        select 1 from ${events} as later
        where later.proposal_id = ${proposalId} and later.type = 'send_unconfirmed' and later.id > ${attemptId}
      )
    )
  ))`;

export const isSnapshot = (snapshot: ApprovedSnapshot) =>
  sql`${proposals.approvedSnapshot} = ${JSON.stringify(snapshot)}::jsonb`;

// Notes that nobody knows whether the email went out. The status stays `sending`.
export async function recordUnconfirmed(proposalId: string, attemptId: number, message: string, reason: string) {
  await getDb().execute(sql`
    insert into ${events} (proposal_id, actor, type, comment, error)
    select ${proposals.id}, 'system', 'send_unconfirmed', ${message}::text, ${reason}::text
    from ${proposals}
    where ${and(eq(proposals.id, proposalId), eq(proposals.status, "sending"), isLatestAttempt(proposalId, attemptId))}
  `);
}
