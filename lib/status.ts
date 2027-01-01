import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { events, proposals } from "@/db/schema";
import { errorReason } from "./errors";
import type { ApprovedSnapshot, EventDetails } from "./proposal";
import type { Role, Session } from "./session";

export type Status = (typeof proposals.$inferSelect)["status"];

// Text can change only in these. Every other status is locked.
export const EDITABLE: Status[] = ["draft", "changes_requested"];
export const isEditable = (status: Status) => EDITABLE.includes(status);

type Rule = {
  role: Role | "system";
  from: Status[];
  to: Status;
  event: string;
  // The approved snapshot is cleared unless this is set.
  keepSnapshot?: true;
};

// Every allowed status change. `sending` leads only to delivery results. `sent`
// is final unless the app finds Gmail's notice that the email bounced.
const TRANSITIONS = {
  submit: { role: "salesperson", from: EDITABLE, to: "pending_approval", event: "submitted" },
  approve: { role: "approver", from: ["pending_approval"], to: "approved", event: "approved" },
  request_changes: { role: "approver", from: ["pending_approval"], to: "changes_requested", event: "changes_requested" },
  reopen: { role: "salesperson", from: ["approved", "send_failed"], to: "draft", event: "reopened" },
  withdraw: { role: "approver", from: ["approved", "send_failed"], to: "changes_requested", event: "approval_withdrawn" },
  start_send: { role: "salesperson", from: ["approved", "send_failed"], to: "sending", event: "send_started", keepSnapshot: true },
  record_sent: { role: "system", from: ["sending"], to: "sent", event: "sent", keepSnapshot: true },
  record_failure: { role: "system", from: ["sending"], to: "send_failed", event: "send_failed", keepSnapshot: true },
  record_bounce: { role: "salesperson", from: ["sent"], to: "draft", event: "bounced" },
  mark_sent: { role: "salesperson", from: ["sending"], to: "sent", event: "marked_sent", keepSnapshot: true },
  mark_not_sent: { role: "salesperson", from: ["sending"], to: "send_failed", event: "marked_failed", keepSnapshot: true },
} satisfies Record<string, Rule>;

export type Transition = keyof typeof TRANSITIONS;

export const MOVED_ON = "This proposal has already moved on, or it changed. Reload the page to see the latest version.";

export const canStart = (action: Transition, status: Status) =>
  (TRANSITIONS[action].from as Status[]).includes(status);

export type ChangeOptions = {
  comment?: string | null;
  error?: string;
  details?: EventDetails;
  // An extra condition that must still hold when the row is updated.
  unchanged?: SQL;
  // Saved with an approval.
  snapshot?: ApprovedSnapshot;
};

// Applies one status change. Returns a message to show, or null on success.
export async function changeStatus(
  id: string,
  action: Transition,
  user: Session,
  options: ChangeOptions = {},
): Promise<string | null> {
  const change = await applyChange(id, action, user, options);
  return "message" in change ? change.message : null;
}

// Applies one status change and returns the id of its event, or a message.
// `user` is null when the app itself makes the change.
export async function applyChange(
  id: string,
  action: Transition,
  user: Session | null,
  options: ChangeOptions = {},
): Promise<{ eventId: number } | { message: string }> {
  const { role, from, to, event, keepSnapshot }: Rule = TRANSITIONS[action];
  const { comment = null, error: reason = null, details, unchanged } = options;
  const snapshot = keepSnapshot
    ? sql`approved_snapshot`
    : sql`${options.snapshot ? JSON.stringify(options.snapshot) : null}::jsonb`;
  const db = getDb();
  try {
    const [, logged] = await db.batch([
      // Waits for any edit in progress, so the next statement sees its result.
      db.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, id)).for("update"),
      // One statement: the event is written only if the status really changed.
      db.execute<{ id: number }>(sql`
        with changed as (
          update ${proposals}
          set status = ${to}, approved_snapshot = ${snapshot}, generation_started_at = null
          where ${and(eq(proposals.id, id), inArray(proposals.status, from), unchanged)}
          returning id
        )
        insert into ${events} (proposal_id, actor, actor_name, type, comment, error, details)
        select changed.id, ${role}, ${user?.name ?? null}::text, ${event}, ${comment}::text, ${reason}::text, ${details ? JSON.stringify(details) : null}::jsonb
        from changed
        returning id
      `),
    ]);
    const [saved] = logged.rows;
    return saved ? { eventId: saved.id } : { message: MOVED_ON };
  } catch (error) {
    console.error(`${action} on proposal ${id} failed`, error);
    try {
      await db.insert(events).values({ proposalId: id, actor: role, actorName: user?.name, type: `${action}_failed`, error: errorReason(error) });
    } catch (logError) {
      console.error(`Recording the failed ${action} of ${id} also failed`, logError);
    }
    return { message: "Something went wrong and the status was not changed. Please try again." };
  }
}
