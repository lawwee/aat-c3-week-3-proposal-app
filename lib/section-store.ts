import { and, count, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { events, proposals, sectionVersions } from "@/db/schema";
import { errorReason } from "./errors";
import { GENERATION_CLAIM_MS, GenerationError } from "./generate";
import { MAX_CLAUDE_CHANGES } from "./limits";
import { sectionKeySchema, type SectionKey, type Sections } from "./prompt";
import { sectionInputs, type Confirmation, type CurrentSections } from "./proposal";
import type { Session } from "./session";
import { EDITABLE } from "./status";

export type Proposal = typeof proposals.$inferSelect;

const CLAUDE_CHANGES = ["sections_updated", "section_revised"];

const hasSections = sql`exists (select 1 from ${sectionVersions} where ${sectionVersions.proposalId} = ${proposals.id})`;
const underLimit = sql`(
  select count(*) from ${events}
  where ${events.proposalId} = ${proposals.id} and ${inArray(events.type, CLAUDE_CHANGES)}
) < ${MAX_CLAUDE_CHANGES}`;

// Nothing else is writing to the proposal, or the last writer stopped partway.
export const claimIsFree = () =>
  or(isNull(proposals.generationStartedAt), lt(proposals.generationStartedAt, new Date(Date.now() - GENERATION_CLAIM_MS)));

export const isClaimed = ({ generationStartedAt }: Pick<Proposal, "generationStartedAt">) =>
  generationStartedAt !== null && Date.now() - generationStartedAt.getTime() < GENERATION_CLAIM_MS;

// True in the database only if the intake and every section are still the ones
// that were read. New section versions always get a higher id.
export function isUnchanged({ intake, supportingMaterial, id }: Proposal, current: CurrentSections) {
  const newest = Math.max(...Object.values(current).map((section) => section.id));
  return sql`(
    ${proposals.intake} = ${JSON.stringify(intake)}::jsonb
    and ${proposals.supportingMaterial} is not distinct from ${supportingMaterial}::text
    and (select max(id) from ${sectionVersions} where proposal_id = ${id}) = ${newest}
  )`;
}

export async function loadProposal(id: string): Promise<Proposal | undefined> {
  const [proposal] = await getDb().select().from(proposals).where(eq(proposals.id, id));
  return proposal;
}

// The newest version of each section with its confirmations, or null if the
// proposal has not been generated.
export async function loadSections(proposalId: string): Promise<CurrentSections | null> {
  const db = getDb();
  const [rows, confirmed] = await db.batch([
    db.selectDistinctOn([sectionVersions.key], {
      id: sectionVersions.id,
      key: sectionVersions.key,
      content: sectionVersions.content,
      inputs: sectionVersions.inputs,
    })
      .from(sectionVersions)
      .where(eq(sectionVersions.proposalId, proposalId))
      .orderBy(sectionVersions.key, desc(sectionVersions.id)),
    db
      .select({ details: events.details, actor: events.actor, actorName: events.actorName, createdAt: events.createdAt })
      .from(events)
      .where(and(eq(events.proposalId, proposalId), eq(events.type, "section_confirmed")))
      .orderBy(desc(events.id)),
  ]);
  const confirmationsOf = (versionId: number): Confirmation[] =>
    confirmed.flatMap(({ details, ...row }) =>
      details?.inputs && details.versionId === versionId ? [{ ...row, inputs: details.inputs }] : [],
    );
  const current = Object.fromEntries(rows.map(({ key, ...row }) => [key, { ...row, confirmations: confirmationsOf(row.id) }]));
  return sectionKeySchema.options.every((key) => current[key]) ? (current as CurrentSections) : null;
}

export async function claudeChangesLeft(proposalId: string) {
  const [{ used }] = await getDb()
    .select({ used: count() })
    .from(events)
    .where(and(eq(events.proposalId, proposalId), inArray(events.type, CLAUDE_CHANGES)));
  return Math.max(0, MAX_CLAUDE_CHANGES - used);
}

// Runs one Claude job on a proposal that can be edited: claims the proposal so
// nothing else can start, calls `write`, then saves its sections and the event
// together. Returns a message to show, or null on success. `write` can return a
// message to stop without saving anything.
export async function runClaudeJob(
  id: string,
  user: Session,
  job: {
    kind: "generate" | "revise";
    event: "proposal_generated" | "sections_updated" | "section_revised";
    write: (proposal: Proposal) => Promise<Partial<Sections> | string>;
  },
): Promise<string | null> {
  const db = getDb();
  const generating = job.kind === "generate";
  const allowed = generating ? sql`not ${hasSections}` : hasSections;
  const claim = new Date();
  // True only while this request still holds the proposal.
  const held = and(eq(proposals.id, id), inArray(proposals.status, EDITABLE), eq(proposals.generationStartedAt, claim));
  const release = () => db.update(proposals).set({ generationStartedAt: null }).where(held);

  try {
    // One statement checks and claims, so only one of two clicks gets through.
    const [proposal] = await db
      .update(proposals)
      .set({ generationStartedAt: claim })
      .where(
        and(eq(proposals.id, id), inArray(proposals.status, EDITABLE), allowed, generating ? undefined : underLimit, claimIsFree()),
      )
      .returning();
    if (!proposal) {
      if (generating) {
        return "This proposal has already been generated, is being generated now, or is locked. Reload the page to see it.";
      }
      return (await claudeChangesLeft(id)) === 0
        ? `This proposal has used all ${MAX_CLAUDE_CHANGES} Claude changes. You can still edit the text yourself.`
        : "Claude is already working on this proposal, or it is locked. Reload the page to see it.";
    }

    const sections = await job.write(proposal);
    if (typeof sections === "string") {
      await release();
      return sections;
    }
    if (!(await save(proposal, sections))) {
      throw new GenerationError(
        "The proposal changed while Claude was writing, so the result was not saved. Please try again.",
        "The proposal changed during generation",
      );
    }
    return null;
  } catch (error) {
    console.error(`Claude job ${job.event} on proposal ${id} failed`, error);
    await recordFailure(error);
    return error instanceof GenerationError
      ? error.userMessage
      : "Something went wrong and nothing was saved. Please try again.";
  }

  // One transaction: every section and the event are saved, or nothing is.
  async function save({ intake, supportingMaterial }: Proposal, sections: Partial<Sections>) {
    const rows = (Object.entries(sections) as [SectionKey, string][]).map(
      ([key, content]) => sql`(${key}::text, ${content}::text)`,
    );
    const inputs = JSON.stringify(sectionInputs(intake, supportingMaterial));
    const details = JSON.stringify({ sections: Object.keys(sections) });
    const [, , saved] = await db.batch([
      // Locks the row, so an edit cannot land between these statements.
      db.select({ id: proposals.id }).from(proposals).where(held).for("update"),
      db.execute(sql`
        insert into ${events} (proposal_id, actor, actor_name, type, details)
        select ${proposals.id}, ${user.role}, ${user.name}, ${job.event}, ${details}::jsonb from ${proposals} where ${held} and ${allowed}
      `),
      db.execute(sql`
        insert into ${sectionVersions} (proposal_id, key, content, inputs)
        select ${proposals.id}, section.key, section.content, ${inputs}::jsonb
        from ${proposals} cross join (values ${sql.join(rows, sql`, `)}) as section (key, content)
        where ${held} and ${allowed}
        returning id
      `),
      release(),
    ]);
    return saved.rows.length === rows.length;
  }

  async function recordFailure(error: unknown) {
    const type = generating ? "generation_failed" : "revision_failed";
    try {
      await db.batch([
        db.insert(events).values({ proposalId: id, actor: user.role, actorName: user.name, type, error: errorReason(error) }),
        release(),
      ]);
    } catch (logError) {
      console.error(`Recording the failed Claude job on ${id} also failed`, logError);
    }
  }
}
