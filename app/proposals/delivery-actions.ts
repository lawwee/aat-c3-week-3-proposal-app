"use server";

import { desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { events } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { findBounce } from "@/lib/bounce";
import { isLatestAttempt, isSnapshot, isUnconfirmed, recordUnconfirmed } from "@/lib/delivery";
import { clientEmail, emailSettings, newMessageId, sendClientEmail } from "@/lib/email";
import { errorReason } from "@/lib/errors";
import { snapshotFingerprint } from "@/lib/proposal";
import { loadProposal } from "@/lib/section-store";
import { MOVED_ON, applyChange, canStart, type ChangeOptions, type Transition } from "@/lib/status";

const NOT_FOUND = "This proposal does not exist.";

// Emails the approved proposal to the client. `fingerprint` is the snapshot the
// salesperson confirmed. Returns a message to show, or null when the page
// itself shows the result.
export async function sendProposal(id: string, fingerprint: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;

  const settings = emailSettings();
  if ("missing" in settings) return `Sending is not set up. Check these settings: ${settings.missing.join(", ")}.`;

  let proposal;
  try {
    proposal = await loadProposal(id);
  } catch (error) {
    console.error(`Loading proposal ${id} to send it failed: ${errorReason(error)}`);
    return "Could not load the proposal, so nothing was sent. Please try again.";
  }
  if (!proposal) return NOT_FOUND;
  const { approvedSnapshot: snapshot, status, shareToken, intake } = proposal;
  if (!snapshot || !canStart("start_send", status) || snapshotFingerprint(snapshot) !== fingerprint) return MOVED_ON;
  const email = clientEmail(snapshot, intake.company_name, shareToken, settings.appUrl);

  // Claims the send and records the attempt in one statement. Only one request
  // can win, and without this record nothing is sent.
  const messageId = newMessageId(settings);
  const claim = await applyChange(id, "start_send", user, { unchanged: isSnapshot(snapshot), details: { recipient: email.to, messageId } });
  if ("message" in claim) {
    revalidatePath(`/proposals/${id}`);
    return claim.message === MOVED_ON ? MOVED_ON : "The attempt could not be recorded, so nothing was sent. Reload the page and try again.";
  }
  const attemptId = claim.eventId;

  const result = await sendClientEmail(email, messageId, settings);
  if (result.outcome !== "sent") console.error(`Sending proposal ${id}: ${result.outcome}. ${result.reason}`);

  let message: string | null = null;
  if (result.outcome === "sent") {
    const details = { recipient: email.to, messageId: result.messageId };
    message = await record(id, attemptId, "record_sent", { details }, "Gmail accepted the email, but this could not be saved.");
  } else if (result.outcome === "failed") {
    const { message: comment, reason: error } = result;
    const details = { recipient: email.to };
    message = await record(id, attemptId, "record_failure", { comment, error, details }, `${comment} This could not be saved.`);
  } else {
    message = await noteUnconfirmed(id, attemptId, result.message, result.reason);
  }
  revalidatePath(`/proposals/${id}`);
  return message;
}

export async function markSent(id: string, attemptId: number): Promise<string | null> {
  return resolve(id, attemptId, "mark_sent");
}

export async function markNotSent(id: string, attemptId: number): Promise<string | null> {
  return resolve(id, attemptId, "mark_not_sent");
}

// Unlocks a sent proposal, but only if Gmail's own notice says that this exact
// email could not be delivered. Nobody can unlock it on their word alone.
export async function checkForBounce(id: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;
  const settings = emailSettings();
  if ("missing" in settings) return `The inbox cannot be checked. Check these settings: ${settings.missing.join(", ")}.`;

  let proposal, history;
  try {
    [proposal, history] = await Promise.all([
      loadProposal(id),
      getDb().select().from(events).where(eq(events.proposalId, id)).orderBy(desc(events.id)),
    ]);
  } catch (error) {
    console.error(`Loading proposal ${id} to check for a bounce failed: ${errorReason(error)}`);
    return "Could not load the proposal, so nothing was changed. Please try again.";
  }
  if (!proposal) return NOT_FOUND;
  if (!canStart("record_bounce", proposal.status)) return MOVED_ON;
  const attempt = history.find(({ type }) => type === "send_started");
  // Older attempts stored the id only once Gmail had accepted the email.
  const messageId = attempt?.details?.messageId ?? history.find(({ type }) => type === "sent")?.details?.messageId;
  const recipient = attempt?.details?.recipient;
  if (!attempt || !messageId || !recipient) {
    return "This email was sent before the app could check for bounces, so it stays as sent.";
  }

  const result = await findBounce({ messageId, recipient, sentAt: attempt.createdAt }, settings);
  if (result.outcome === "unavailable") {
    console.error(`Checking whether proposal ${id} bounced failed. ${result.reason}`);
    return `${result.message} Nothing was changed.`;
  }
  if (result.outcome === "none") {
    return "Gmail has not reported that this email bounced, so the proposal stays as sent. A notice usually arrives within minutes, but can take up to three days.";
  }
  const change = await applyChange(id, "record_bounce", user, {
    unchanged: isLatestAttempt(id, attempt.id),
    comment: `Gmail could not deliver the email to ${recipient}. Correct the client's email address with Edit, then submit the proposal for approval again.`,
    error: result.reason,
    details: { recipient, messageId },
  });
  if ("message" in change) return change.message;
  revalidatePath(`/proposals/${id}`);
  return null;
}

// Settles an unconfirmed attempt after the salesperson has checked Gmail.
async function resolve(id: string, attemptId: number, action: "mark_sent" | "mark_not_sent") {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success || !z.int32().safeParse(attemptId).success) return NOT_FOUND;

  let recipient;
  try {
    recipient = (await loadProposal(id))?.approvedSnapshot?.clientEmail;
  } catch (error) {
    console.error(`Loading proposal ${id} to ${action} failed: ${errorReason(error)}`);
    return "Could not load the proposal, so nothing was changed. Please try again.";
  }
  const change = await applyChange(id, action, user, { unchanged: isUnconfirmed(id, attemptId), details: { recipient } });
  if ("message" in change) return change.message;
  revalidatePath(`/proposals/${id}`);
  return null;
}

// Saves the result of a finished attempt, trying the database twice. The email
// itself is never sent again. If it cannot be saved, the attempt is unconfirmed.
async function record(id: string, attemptId: number, action: Transition, options: ChangeOptions, unsaved: string) {
  for (let tries = 0; tries < 2; tries++) {
    const change = await applyChange(id, action, null, { ...options, unchanged: isLatestAttempt(id, attemptId) });
    // MOVED_ON means it was already settled, so the page shows the right status.
    if (!("message" in change) || change.message === MOVED_ON) return null;
  }
  return noteUnconfirmed(id, attemptId, unsaved, "The database did not save the result");
}

async function noteUnconfirmed(id: string, attemptId: number, message: string, reason: string) {
  try {
    await recordUnconfirmed(id, attemptId, message, reason);
    return null;
  } catch (error) {
    console.error(`Recording that proposal ${id} is unconfirmed failed: ${errorReason(error)}`);
    return `${message} Do not send it again. Reload the page in a few minutes, check Gmail, then mark it as sent or not sent.`;
  }
}
