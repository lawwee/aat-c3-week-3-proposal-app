import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { events, proposals } from "@/db/schema";
import { errorReason } from "./errors";
import type { ApprovedSnapshot } from "./proposal";

type Status = (typeof proposals.$inferSelect)["status"];

// Text can change only in these. Every other status is locked.
export const EDITABLE: Status[] = ["draft", "changes_requested"];
export const isEditable = (status: Status) => EDITABLE.includes(status);

// Every allowed status change. `sent` is in no `from` list, so nothing can
// reopen a sent proposal.
const TRANSITIONS = {
  submit: { role: "salesperson", from: EDITABLE, to: "pending_approval", event: "submitted" },
  approve: { role: "approver", from: ["pending_approval"], to: "approved", event: "approved" },
  request_changes: { role: "approver", from: ["pending_approval"], to: "changes_requested", event: "changes_requested" },
  reopen: { role: "salesperson", from: ["approved", "send_failed"], to: "draft", event: "reopened" },
  withdraw: { role: "approver", from: ["approved", "send_failed"], to: "changes_requested", event: "approval_withdrawn" },
} satisfies Record<string, { role: "salesperson" | "approver"; from: Status[]; to: Status; event: string }>;

export type Transition = keyof typeof TRANSITIONS;

export const MOVED_ON = "This proposal has already moved on, or it changed. Reload the page to see the latest version.";

export const canStart = (action: Transition, status: Status) =>
  (TRANSITIONS[action].from as Status[]).includes(status);

// Applies one status change, or returns a message to show. `unchanged` is an
// extra condition that must still hold when the row is updated. The snapshot is
// cleared by every change except an approval.
export async function changeStatus(
  id: string,
  action: Transition,
  options: { comment?: string | null; unchanged?: SQL; snapshot?: ApprovedSnapshot } = {},
): Promise<string | null> {
  const { role, from, to, event } = TRANSITIONS[action];
  const snapshot = options.snapshot ? JSON.stringify(options.snapshot) : null;
  const db = getDb();
  try {
    const [, logged] = await db.batch([
      // Waits for any edit in progress, so the next statement sees its result.
      db.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, id)).for("update"),
      // One statement: the event is written only if the status really changed.
      db.execute(sql`
        with changed as (
          update ${proposals}
          set status = ${to}, approved_snapshot = ${snapshot}::jsonb, generation_started_at = null
          where ${and(eq(proposals.id, id), inArray(proposals.status, from), options.unchanged)}
          returning id
        )
        insert into ${events} (proposal_id, actor, type, comment)
        select changed.id, ${role}, ${event}, ${options.comment ?? null}::text from changed
        returning id
      `),
    ]);
    return logged.rows.length === 1 ? null : MOVED_ON;
  } catch (error) {
    console.error(`${action} on proposal ${id} failed`, error);
    try {
      await db.insert(events).values({ proposalId: id, actor: role, type: `${action}_failed`, error: errorReason(error) });
    } catch (logError) {
      console.error(`Recording the failed ${action} of ${id} also failed`, logError);
    }
    return "Something went wrong and the status was not changed. Please try again.";
  }
}
