"use server";

import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { events, proposals, sectionVersions } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { GenerationError, generateSections, reviseSections } from "@/lib/generate";
import { parseIntake, type FieldErrors } from "@/lib/intake";
import { INSTRUCTION_MAX, SECTION_MAX } from "@/lib/limits";
import { sectionKeySchema, type SectionKey, type Sections } from "@/lib/prompt";
import { outdatedSections, sectionHash, type CurrentSections } from "@/lib/proposal";
import { claimIsFree, loadSections, runClaudeJob } from "@/lib/section-store";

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
        // Clearing the claim discards a generation that is using the old intake.
        .set({ intake: parsed.intake, supportingMaterial: parsed.supportingMaterial, generationStartedAt: null })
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

// The actions below return a message to show, or null on success.
const NOT_FOUND = "This proposal does not exist.";

export async function generateProposal(id: string): Promise<string | null> {
  const { role } = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;

  const message = await runClaudeJob(id, role, {
    kind: "generate",
    event: "proposal_generated",
    write: async ({ intake, supportingMaterial }) => {
      if (![intake.company_name, intake.client_needs_summary, intake.project_scope].every((value) => value?.trim())) {
        throw new GenerationError(
          "Add the company name, client needs and project scope before generating.",
          "Company, needs or scope is empty",
        );
      }
      return generateSections(intake, supportingMaterial);
    },
  });
  if (message) return message;
  redirect(`/proposals/${id}`);
}

// Rewrites the sections whose intake details changed, in one Claude call.
export async function updateOutdatedSections(id: string): Promise<string | null> {
  const { role } = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;

  const message = await runClaudeJob(id, role, {
    kind: "revise",
    event: "sections_updated",
    write: async ({ intake, supportingMaterial }) => {
      const current = await requireSections(id);
      const keys = outdatedSections(current, intake, supportingMaterial);
      if (keys.length === 0) return "Every section already matches the intake. Reload the page to see the latest text.";
      return reviseSections(intake, supportingMaterial, contents(current), keys, null);
    },
  });
  if (!message) revalidatePath(`/proposals/${id}`);
  return message;
}

export async function reviseSection(id: string, key: SectionKey, instruction: string): Promise<string | null> {
  const { role } = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success || !sectionKeySchema.safeParse(key).success) return NOT_FOUND;
  const parsed = z.string().trim().min(1).max(INSTRUCTION_MAX).safeParse(instruction);
  if (!parsed.success) return `Say what to change, in up to ${INSTRUCTION_MAX} characters.`;

  const message = await runClaudeJob(id, role, {
    kind: "revise",
    event: "section_revised",
    write: async ({ intake, supportingMaterial }) =>
      reviseSections(intake, supportingMaterial, contents(await requireSections(id)), [key], parsed.data),
  });
  if (!message) revalidatePath(`/proposals/${id}`);
  return message;
}

// Saves text typed by the salesperson. `versionId` is the version they started
// from, so an edit cannot overwrite newer text they have not seen.
export async function editSection(id: string, key: SectionKey, versionId: number, text: string): Promise<string | null> {
  const { role } = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success || !sectionKeySchema.safeParse(key).success || !z.int32().safeParse(versionId).success) {
    return NOT_FOUND;
  }
  const parsed = z.string().trim().min(1).max(SECTION_MAX).safeParse(text);
  if (!parsed.success) return `Enter between 1 and ${SECTION_MAX.toLocaleString("en")} characters.`;

  try {
    const db = getDb();
    const [proposal] = await db.select().from(proposals).where(eq(proposals.id, id));
    if (!proposal) return NOT_FOUND;
    if (proposal.status !== "draft") return NOT_EDITABLE;

    // A person has reviewed the text, so it counts as matching the intake they saw.
    const hash = sectionHash(key, proposal.intake, proposal.supportingMaterial);
    const canSave = and(
      eq(proposals.id, id),
      eq(proposals.status, "draft"),
      claimIsFree(),
      sql`(select max(id) from ${sectionVersions} where proposal_id = ${id} and key = ${key}) = ${versionId}`,
    );
    const [, , saved] = await db.batch([
      // Locks the row, so Claude cannot start between these statements.
      db.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, id)).for("update"),
      db.execute(sql`
        insert into ${events} (proposal_id, actor, type)
        select ${proposals.id}, ${role}, 'section_edited' from ${proposals} where ${canSave}
      `),
      db.execute(sql`
        insert into ${sectionVersions} (proposal_id, key, content, input_hash)
        select ${proposals.id}, ${key}, ${parsed.data}, ${hash} from ${proposals} where ${canSave}
        returning id
      `),
    ]);
    if (saved.rows.length === 0) {
      return "This section changed, or Claude is working on it, so your text was not saved. Copy your text, then reload the page.";
    }
  } catch (error) {
    console.error(`Editing ${key} of proposal ${id} failed`, error);
    return SAVE_FAILED;
  }
  revalidatePath(`/proposals/${id}`);
  return null;
}

async function requireSections(id: string) {
  const current = await loadSections(id);
  if (!current) throw new Error("The proposal is missing a section");
  return current;
}

function contents(current: CurrentSections) {
  return Object.fromEntries(Object.entries(current).map(([key, { content }]) => [key, content])) as Sections;
}
