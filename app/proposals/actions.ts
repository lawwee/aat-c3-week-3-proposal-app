"use server";

import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { events, proposals, sectionVersions } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { GenerationError, generateSections, reviseSections } from "@/lib/generate";
import { parseIntake, type FieldErrors } from "@/lib/intake";
import { FIELDS, WORDING_KEYS } from "@/lib/intake-fields";
import { INSTRUCTION_MAX, SECTION_MAX } from "@/lib/limits";
import { sectionKeySchema, type SectionKey } from "@/lib/prompt";
import {
  checkSections,
  currentTexts,
  detailKeySchema,
  detailText,
  formFingerprint,
  isFlagged,
  proposalFingerprint,
  sectionInputs,
  standardText,
  type DetailKey,
} from "@/lib/proposal";
import { claimIsFree, isClaimed, isUnchanged, loadProposal, loadSections, runClaudeJob } from "@/lib/section-store";
import type { Session } from "@/lib/session";
import { EDITABLE, MOVED_ON, isEditable } from "@/lib/status";

export type FormState = { message: string; errors: FieldErrors } | null;

const INVALID = "Please fix the highlighted fields.";
const SAVE_FAILED = "Could not save. Your text is still here; please try again.";
const DETAILS_CHANGED =
  "These details changed after you opened this page, so nothing was saved. Your text is still here: copy what you need, then reload the page.";
const NOT_EDITABLE = "This proposal is locked and can no longer be edited.";

export async function createProposal(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireRole("salesperson");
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
        intake: { ...parsed.intake, salesperson_name: user.name },
        supportingMaterial: parsed.supportingMaterial,
      }),
      db.insert(events).values({ proposalId: id, actor: user.role, actorName: user.name, type: "proposal_created" }),
    ]);
  } catch (error) {
    console.error("Creating proposal failed", error);
    return { message: SAVE_FAILED, errors: {} };
  }
  redirect(`/proposals/${id}`);
}

// `seen` is the fingerprint of the details the form was filled with, so an old
// page cannot overwrite newer ones.
export async function updateProposal(id: string, seen: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return { message: NOT_EDITABLE, errors: {} };
  const parsed = parseIntake(formData);
  if (!parsed.ok) return { message: INVALID, errors: parsed.errors };

  try {
    const proposal = await loadProposal(id);
    if (!proposal || !isEditable(proposal.status)) return { message: NOT_EDITABLE, errors: {} };
    const { intake, supportingMaterial } = proposal;
    if (formFingerprint(intake, supportingMaterial) !== seen) return { message: DETAILS_CHANGED, errors: {} };

    // Keeps what the form does not show: the creator's name and any wording
    // edited on the proposal. Keys with no value are left out of the JSON.
    const kept = Object.fromEntries((["salesperson_name", ...WORDING_KEYS] as const).map((key) => [key, intake[key]]));
    // One statement: the event is written only if the details were really saved.
    // Clearing the claim discards a generation that is using the old intake.
    const saved = await getDb().execute(sql`
      with changed as (
        update ${proposals}
        set intake = ${JSON.stringify({ ...parsed.intake, ...kept })}::jsonb,
          supporting_material = ${parsed.supportingMaterial}::text,
          generation_started_at = null
        where ${and(eq(proposals.id, id), inArray(proposals.status, EDITABLE))}
          and intake = ${JSON.stringify(intake)}::jsonb
          and supporting_material is not distinct from ${supportingMaterial}::text
        returning id
      )
      insert into ${events} (proposal_id, actor, actor_name, type)
      select changed.id, ${user.role}, ${user.name}, 'proposal_updated' from changed
      returning id
    `);
    if (saved.rows.length === 0) return { message: DETAILS_CHANGED, errors: {} };
  } catch (error) {
    console.error(`Updating proposal ${id} failed`, error);
    return { message: SAVE_FAILED, errors: {} };
  }
  redirect(`/proposals/${id}`);
}

// The actions below return a message to show, or null on success.
const NOT_FOUND = "This proposal does not exist.";
const NOT_REVISED =
  "Claude made no changes, so nothing was saved. It cannot add prices, discounts, dates, durations, guarantees or promised results. Try a different instruction, or use Edit text.";
const SECTION_CHANGED =
  "This section changed, or Claude is working on it, so your text was not saved. Copy your text, then reload the page.";
const CLAUDE_BUSY = "Claude is working on this proposal. Reload the page in a minute.";

export async function generateProposal(id: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success) return NOT_FOUND;

  const message = await runClaudeJob(id, user, {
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

// Rewrites the chosen sections in one Claude call. Any that no intake change
// could have affected are left alone.
export async function updateOutdatedSections(id: string, keys: SectionKey[]): Promise<string | null> {
  const user = await requireRole("salesperson");
  const chosen = sectionList.safeParse(keys);
  if (!z.guid().safeParse(id).success || !chosen.success) return NOT_FOUND;

  const message = await runClaudeJob(id, user, {
    kind: "revise",
    event: "sections_updated",
    write: async ({ intake, supportingMaterial }) => {
      const current = await requireSections(id);
      const flagged = checkSections(current, sectionInputs(intake, supportingMaterial))
        .filter((check) => isFlagged(check) && chosen.data.includes(check.key))
        .map(({ key }) => key);
      if (flagged.length === 0) return "These sections already match the intake. Reload the page to see the latest text.";
      const previous = Object.fromEntries(
        flagged.flatMap((key) => {
          const written = current[key].inputs;
          return written ? [[key, { project_scope: written.project_scope, recommended_services: written.recommended_services }]] : [];
        }),
      );
      return reviseSections(intake, supportingMaterial, currentTexts(current), flagged, null, previous);
    },
  });
  if (!message) revalidatePath(`/proposals/${id}`);
  return message;
}

export async function reviseSection(id: string, key: SectionKey, instruction: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success || !sectionKeySchema.safeParse(key).success) return NOT_FOUND;
  const parsed = z.string().trim().min(1).max(INSTRUCTION_MAX).safeParse(instruction);
  if (!parsed.success) return `Say what to change, in up to ${INSTRUCTION_MAX} characters.`;

  const message = await runClaudeJob(id, user, {
    kind: "revise",
    event: "section_revised",
    write: async ({ intake, supportingMaterial }) => {
      const texts = currentTexts(await requireSections(id));
      const revised = await reviseSections(intake, supportingMaterial, texts, [key], parsed.data);
      // Claude leaves the text alone when the rules do not allow the request.
      return revised[key] === texts[key] ? NOT_REVISED : revised;
    },
  });
  if (!message) revalidatePath(`/proposals/${id}`);
  return message;
}

// Records that flagged sections are still accurate for the current intake.
// `fingerprint` is what the salesperson was looking at when they confirmed.
export async function confirmSections(id: string, fingerprint: string, keys: SectionKey[]): Promise<string | null> {
  const user = await requireRole("salesperson");
  const chosen = sectionList.safeParse(keys);
  if (!z.guid().safeParse(id).success || !chosen.success) return NOT_FOUND;

  try {
    const [proposal, current] = await Promise.all([loadProposal(id), loadSections(id)]);
    if (!proposal || !current) return NOT_FOUND;
    const { intake, supportingMaterial } = proposal;
    if (!isEditable(proposal.status)) return NOT_EDITABLE;
    if (isClaimed(proposal)) return CLAUDE_BUSY;
    if (proposalFingerprint(intake, supportingMaterial, current) !== fingerprint) return MOVED_ON;

    const inputs = sectionInputs(intake, supportingMaterial);
    const confirmed = checkSections(current, inputs).filter((check) => isFlagged(check) && chosen.data.includes(check.key));
    if (confirmed.length === 0) return "These sections are already up to date. Reload the page.";
    const rows = confirmed.map(({ key }) => {
      const details = { sections: [key], versionId: current[key].id, inputs };
      return sql`(${JSON.stringify(details)}::jsonb)`;
    });

    const db = getDb();
    const [, saved] = await db.batch([
      // Locks the row, so nothing can change between these statements.
      db.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, id)).for("update"),
      db.execute(sql`
        insert into ${events} (proposal_id, actor, actor_name, type, details)
        select ${proposals.id}, ${user.role}, ${user.name}, 'section_confirmed', item.details
        from ${proposals} cross join (values ${sql.join(rows, sql`, `)}) as item (details)
        where ${and(eq(proposals.id, id), inArray(proposals.status, EDITABLE), claimIsFree(), isUnchanged(proposal, current))}
          and not exists (
            select 1 from ${events} as earlier
            where earlier.proposal_id = ${id} and earlier.type = 'section_confirmed' and earlier.details = item.details
          )
        returning id
      `),
    ]);
    if (saved.rows.length === 0) return MOVED_ON;
  } catch (error) {
    console.error(`Confirming sections of proposal ${id} failed`, error);
    return "Could not save your confirmation. Please try again.";
  }
  revalidatePath(`/proposals/${id}`);
  return null;
}

// Saves text typed by the salesperson. `versionId` is the version they started
// from, so an edit cannot overwrite newer text they have not seen.
export async function editSection(id: string, key: SectionKey, versionId: number, text: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!isSectionVersion(id, key, versionId)) return NOT_FOUND;
  const parsed = z.string().trim().min(1).max(SECTION_MAX).safeParse(text);
  if (!parsed.success) return `Enter between 1 and ${SECTION_MAX.toLocaleString("en")} characters.`;

  try {
    const proposal = await loadProposal(id);
    if (!proposal) return NOT_FOUND;
    if (!isEditable(proposal.status)) return NOT_EDITABLE;
    // A person has reviewed the text, so it counts as matching the intake they saw.
    const inputs = JSON.stringify(sectionInputs(proposal.intake, proposal.supportingMaterial));
    const saved = await addVersion(id, key, versionId, user, "section_edited", sql`select ${parsed.data}::text, ${inputs}::jsonb`);
    if (!saved) return SECTION_CHANGED;
  } catch (error) {
    console.error(`Editing ${key} of proposal ${id} failed`, error);
    return SAVE_FAILED;
  }
  revalidatePath(`/proposals/${id}`);
  return null;
}

// Saves text typed in a section Claude does not write. Timeline and pricing are
// the same values as in the form. `before` is the text they started from.
export async function editDetail(id: string, key: DetailKey, before: string, text: string): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!z.guid().safeParse(id).success || !detailKeySchema.safeParse(key).success) return NOT_FOUND;
  const max = FIELDS.find((field) => field.key === key)?.max ?? SECTION_MAX;
  const parsed = z.string().trim().min(1).max(max).safeParse(text);
  if (!parsed.success) return `Enter between 1 and ${max.toLocaleString("en")} characters.`;

  try {
    const proposal = await loadProposal(id);
    if (!proposal) return NOT_FOUND;
    const { intake, status } = proposal;
    if (!isEditable(status)) return NOT_EDITABLE;
    if (detailText(intake, key) !== before) return SECTION_CHANGED;

    // Standard wording is not stored, so it keeps following the company name.
    const value = parsed.data === standardText(intake, key) ? null : parsed.data;
    const changes = key === "proposed_solution" ? { [key]: value, proposed_solution_company: value && intake.company_name } : { [key]: value };
    // One statement: the event is written only if the text was really saved.
    const saved = await getDb().execute(sql`
      with changed as (
        update ${proposals} set intake = jsonb_strip_nulls(intake || ${JSON.stringify(changes)}::jsonb)
        where ${and(eq(proposals.id, id), inArray(proposals.status, EDITABLE), claimIsFree())}
          and intake = ${JSON.stringify(intake)}::jsonb
        returning id
      )
      insert into ${events} (proposal_id, actor, actor_name, type, details)
      select changed.id, ${user.role}, ${user.name}, 'section_edited', ${JSON.stringify({ sections: [key] })}::jsonb from changed
      returning id
    `);
    if (saved.rows.length === 0) return SECTION_CHANGED;
  } catch (error) {
    console.error(`Editing ${key} of proposal ${id} failed`, error);
    return SAVE_FAILED;
  }
  revalidatePath(`/proposals/${id}`);
  return null;
}

// Makes an older version current again. The copy keeps the intake details the
// old text was written from, so it is still outdated if they have changed.
export async function restoreSection(id: string, key: SectionKey, versionId: number, oldVersionId: number): Promise<string | null> {
  const user = await requireRole("salesperson");
  if (!isSectionVersion(id, key, versionId) || !isSectionVersion(id, key, oldVersionId)) return NOT_FOUND;

  try {
    const proposal = await loadProposal(id);
    if (!proposal) return NOT_FOUND;
    if (!isEditable(proposal.status)) return NOT_EDITABLE;
    const saved = await addVersion(
      id, key, versionId, user, "section_restored",
      sql`select content, inputs from ${sectionVersions}
        where id = ${oldVersionId} and id <> ${versionId} and proposal_id = ${id} and key = ${key}`,
    );
    if (!saved) return MOVED_ON;
  } catch (error) {
    console.error(`Restoring ${key} of proposal ${id} failed`, error);
    return "Could not restore this version. Please try again.";
  }
  revalidatePath(`/proposals/${id}`);
  return null;
}

// Adds a section version and its event together, but only if the proposal can be
// edited, Claude is not working on it, and `versionId` is still the newest.
// `source` selects the new content and inputs.
async function addVersion(id: string, key: SectionKey, versionId: number, user: Session, event: string, source: SQL) {
  const db = getDb();
  const details = JSON.stringify({ sections: [key] });
  const [, saved] = await db.batch([
    // Locks the row, so nothing can change between these statements.
    db.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, id)).for("update"),
    db.execute(sql`
      with added as (
        insert into ${sectionVersions} (proposal_id, key, content, inputs)
        select ${proposals.id}, ${key}, source.content, source.inputs
        from ${proposals} cross join (${source}) as source (content, inputs)
        where ${and(eq(proposals.id, id), inArray(proposals.status, EDITABLE), claimIsFree())}
          and (select max(id) from ${sectionVersions} where proposal_id = ${id} and key = ${key}) = ${versionId}
        returning proposal_id
      )
      insert into ${events} (proposal_id, actor, actor_name, type, details)
      select added.proposal_id, ${user.role}, ${user.name}, ${event}, ${details}::jsonb from added
      returning id
    `),
  ]);
  return saved.rows.length === 1;
}

const sectionList = z.array(sectionKeySchema).min(1).max(sectionKeySchema.options.length);

function isSectionVersion(id: string, key: SectionKey, versionId: number) {
  return z.guid().safeParse(id).success && sectionKeySchema.safeParse(key).success && z.int32().safeParse(versionId).success;
}

async function requireSections(id: string) {
  const current = await loadSections(id);
  if (!current) throw new Error("The proposal is missing a section");
  return current;
}
