"use server";

import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { events, proposals } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { parseIntake, type FieldErrors } from "@/lib/intake";

export type FormState = { message: string; errors: FieldErrors } | null;

const INVALID = "Please fix the highlighted fields.";
const SAVE_FAILED = "Could not save. Your text is still here; please try again.";
const NOT_EDITABLE = "This proposal can no longer be edited because it is not a draft.";

export async function createProposal(_previous: FormState, formData: FormData): Promise<FormState> {
  const { role } = await requireRole("salesperson");
  const parsed = parseIntake(formData);
  if (!parsed.ok) return { message: INVALID, errors: parsed.errors };

  const id = randomUUID();
  try {
    const db = getDb();
    // One batch is one transaction: both rows are saved, or neither.
    await db.batch([
      db.insert(proposals).values({
        id,
        status: "draft",
        intake: parsed.intake,
        supportingMaterial: parsed.supportingMaterial,
      }),
      db.insert(events).values({ proposalId: id, actor: role, type: "proposal_created" }),
    ]);
  } catch (error) {
    console.error("Creating proposal failed", error);
    return { message: SAVE_FAILED, errors: {} };
  }
  redirect(`/proposals/${id}`);
}

export async function updateProposal(id: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const { role } = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return { message: NOT_EDITABLE, errors: {} };
  const parsed = parseIntake(formData);
  if (!parsed.ok) return { message: INVALID, errors: parsed.errors };

  try {
    const db = getDb();
    const isDraft = and(eq(proposals.id, id), eq(proposals.status, "draft"));
    // The draft check is in both statements, so a proposal that has moved on
    // is not changed and no event is logged for it.
    const [updated] = await db.batch([
      db
        .update(proposals)
        .set({ intake: parsed.intake, supportingMaterial: parsed.supportingMaterial })
        .where(isDraft)
        .returning({ id: proposals.id }),
      db.execute(sql`
        insert into ${events} (proposal_id, actor, type)
        select ${proposals.id}, ${role}, 'proposal_updated' from ${proposals} where ${isDraft}
      `),
    ]);
    if (updated.length === 0) return { message: NOT_EDITABLE, errors: {} };
  } catch (error) {
    console.error(`Updating proposal ${id} failed`, error);
    return { message: SAVE_FAILED, errors: {} };
  }
  redirect(`/proposals/${id}`);
}
