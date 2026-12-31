"use server";

import { and } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { COMMENT_MAX } from "@/lib/limits";
import {
  assembleProposal,
  currentTexts,
  proposalFingerprint,
  submissionProblems,
  type CurrentSections,
} from "@/lib/proposal";
import { claimIsFree, isClaimed, isUnchanged, loadProposal, loadSections, type Proposal } from "@/lib/section-store";
import { MOVED_ON, canStart, changeStatus, type Transition } from "@/lib/status";

// Each action returns a message to show, or null on success. Which status each
// one can start from is defined in lib/status.ts.
const NOT_FOUND = "This proposal does not exist.";
const LOAD_FAILED = "Could not load the proposal, so nothing was changed. Please try again.";
const COMMENT_NEEDED = `Write a comment of up to ${COMMENT_MAX.toLocaleString("en")} characters.`;

export async function submitProposal(id: string, fingerprint: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  const seen = await loadSeen(id, fingerprint, "submit");
  if ("message" in seen) return seen.message;
  const { proposal, current } = seen;

  return finish(id, await changeStatus(id, "submit", user, { unchanged: and(isUnchanged(proposal, current), claimIsFree()) }));
}

export async function approveProposal(id: string, fingerprint: string): Promise<string | null> {
  const user = await requireRole("approver");
  const seen = await loadSeen(id, fingerprint, "approve");
  if ("message" in seen) return seen.message;
  const { proposal, current } = seen;
  const { intake } = proposal;

  return finish(
    id,
    await changeStatus(id, "approve", user, {
      unchanged: isUnchanged(proposal, current),
      snapshot: {
        document: assembleProposal(intake, currentTexts(current)),
        clientName: intake.client_name,
        clientEmail: intake.client_email,
        companyName: intake.company_name,
      },
    }),
  );
}

export async function requestChanges(id: string, fingerprint: string, comment: string): Promise<string | null> {
  const user = await requireRole("approver");
  const text = requiredComment.safeParse(comment);
  if (!text.success) return COMMENT_NEEDED;
  const seen = await loadSeen(id, fingerprint, "request_changes");
  if ("message" in seen) return seen.message;

  const unchanged = isUnchanged(seen.proposal, seen.current);
  return finish(id, await changeStatus(id, "request_changes", user, { comment: text.data, unchanged }));
}

export async function reopenProposal(id: string, comment: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;
  const text = z.string().trim().max(COMMENT_MAX).safeParse(comment);
  if (!text.success) return COMMENT_NEEDED;

  return finish(id, await changeStatus(id, "reopen", user, { comment: text.data || null }));
}

export async function withdrawApproval(id: string, comment: string): Promise<string | null> {
  const user = await requireRole("approver");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;
  const text = requiredComment.safeParse(comment);
  if (!text.success) return COMMENT_NEEDED;

  return finish(id, await changeStatus(id, "withdraw", user, { comment: text.data }));
}

const requiredComment = z.string().trim().min(1).max(COMMENT_MAX);

// Loads the proposal and checks that it is complete and still the version the
// person was looking at.
async function loadSeen(
  id: string,
  fingerprint: string,
  action: Transition,
): Promise<{ message: string } | { proposal: Proposal; current: CurrentSections }> {
  if (!z.guid().safeParse(id).success) return { message: NOT_FOUND };
  try {
    const [proposal, current] = await Promise.all([loadProposal(id), loadSections(id)]);
    if (!proposal) return { message: NOT_FOUND };
    if (!canStart(action, proposal.status)) return { message: MOVED_ON };
    if (isClaimed(proposal)) return { message: "Claude is working on this proposal. Reload the page in a minute." };

    // Asking for changes is always allowed, even if something is missing.
    const problems = submissionProblems(proposal.intake, proposal.supportingMaterial, current);
    if (!current || (problems.length > 0 && action !== "request_changes")) {
      return { message: `This proposal is not ready. ${problems.join(". ")}` };
    }
    if (proposalFingerprint(proposal.intake, proposal.supportingMaterial, current) !== fingerprint) {
      return { message: MOVED_ON };
    }
    return { proposal, current };
  } catch (error) {
    console.error(`Loading proposal ${id} to ${action} failed`, error);
    return { message: LOAD_FAILED };
  }
}

function finish(id: string, message: string | null) {
  if (!message) revalidatePath(`/proposals/${id}`);
  return message;
}
