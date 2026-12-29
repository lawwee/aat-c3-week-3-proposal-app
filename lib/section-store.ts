import { and, count, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { events, proposals, sectionVersions } from "@/db/schema";
import { GENERATION_CLAIM_MS, GenerationError } from "./generate";
import { MAX_CLAUDE_CHANGES } from "./limits";
import { sectionKeySchema, type SectionKey, type Sections } from "./prompt";
import { sectionHash, type CurrentSections } from "./proposal";
import type { Role } from "./session";

type Proposal = typeof proposals.$inferSelect;

const CLAUDE_CHANGES = ["sections_updated", "section_revised"];

const hasSections = sql`exists (select 1 from ${sectionVersions} where ${sectionVersions.proposalId} = ${proposals.id})`;
const underLimit = sql`(
  select count(*) from ${events}
  where ${events.proposalId} = ${proposals.id} and ${inArray(events.type, CLAUDE_CHANGES)}
) < ${MAX_CLAUDE_CHANGES}`;

// Nothing else is writing to the proposal, or the last writer stopped partway.
export const claimIsFree = () =>
  or(isNull(proposals.generationStartedAt), lt(proposals.generationStartedAt, new Date(Date.now() - GENERATION_CLAIM_MS)));

// The newest version of each section, or null if it has not been generated.
export async function loadSections(proposalId: string): Promise<CurrentSections | null> {
  const rows = await getDb()
    .selectDistinctOn([sectionVersions.key], {
      id: sectionVersions.id,
      key: sectionVersions.key,
      content: sectionVersions.content,
      inputHash: sectionVersions.inputHash,
    })
    .from(sectionVersions)
    .where(eq(sectionVersions.proposalId, proposalId))
    .orderBy(sectionVersions.key, desc(sectionVersions.id));
  const current = Object.fromEntries(rows.map(({ key, ...row }) => [key, row]));
  return sectionKeySchema.options.every((key) => current[key]) ? (current as CurrentSections) : null;
}

export async function claudeChangesLeft(proposalId: string) {
  const [{ used }] = await getDb()
    .select({ used: count() })
    .from(events)
    .where(and(eq(events.proposalId, proposalId), inArray(events.type, CLAUDE_CHANGES)));
  return Math.max(0, MAX_CLAUDE_CHANGES - used);
}

// Runs one Claude job on a draft: claims the proposal so nothing else can start,
// calls `write`, then saves its sections and the event together. Returns a
// message to show, or null on success. `write` can return a message to stop
// without calling Claude.
export async function runClaudeJob(
  id: string,
  role: Role,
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
  const held = and(eq(proposals.id, id), eq(proposals.status, "draft"), eq(proposals.generationStartedAt, claim));
  const release = () => db.update(proposals).set({ generationStartedAt: null }).where(held);

  try {
    // One statement checks and claims, so only one of two clicks gets through.
    const [proposal] = await db
      .update(proposals)
      .set({ generationStartedAt: claim })
      .where(
        and(eq(proposals.id, id), eq(proposals.status, "draft"), allowed, generating ? undefined : underLimit, claimIsFree()),
      )
      .returning();
    if (!proposal) {
      if (generating) {
        return "This proposal has already been generated, is being generated now, or is no longer a draft. Reload the page to see it.";
      }
      return (await claudeChangesLeft(id)) === 0
        ? `This proposal has used all ${MAX_CLAUDE_CHANGES} Claude changes. You can still edit the text yourself.`
        : "Claude is already working on this proposal, or it is no longer a draft. Reload the page to see it.";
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
      ([key, content]) => sql`(${key}::text, ${content}::text, ${sectionHash(key, intake, supportingMaterial)}::text)`,
    );
    const [, , saved] = await db.batch([
      // Locks the row, so an edit cannot land between these statements.
      db.select({ id: proposals.id }).from(proposals).where(held).for("update"),
      db.execute(sql`
        insert into ${events} (proposal_id, actor, type)
        select ${proposals.id}, ${role}, ${job.event} from ${proposals} where ${held} and ${allowed}
      `),
      db.execute(sql`
        insert into ${sectionVersions} (proposal_id, key, content, input_hash)
        select ${proposals.id}, section.key, section.content, section.input_hash
        from ${proposals} cross join (values ${sql.join(rows, sql`, `)}) as section (key, content, input_hash)
        where ${held} and ${allowed}
        returning id
      `),
      release(),
    ]);
    return saved.rows.length === rows.length;
  }

  async function recordFailure(error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    const type = generating ? "generation_failed" : "revision_failed";
    try {
      await db.batch([
        db.insert(events).values({ proposalId: id, actor: role, type, error: reason.slice(0, 1000) }),
        release(),
      ]);
    } catch (logError) {
      console.error(`Recording the failed Claude job on ${id} also failed`, logError);
    }
  }
}
