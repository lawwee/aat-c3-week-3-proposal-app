import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { proposals } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { formatDate, formatStatus } from "@/lib/format";
import { GENERATION_CLAIM_MS } from "@/lib/generate";
import { FIELDS, missingFields } from "@/lib/intake-fields";
import type { SectionKey } from "@/lib/prompt";
import { SECTION_LABELS, assembleProposal, findGaps, outdatedSections } from "@/lib/proposal";
import { claudeChangesLeft, loadSections } from "@/lib/section-store";
import { editSection, generateProposal, reviseSection, updateOutdatedSections, updateProposal } from "../actions";
import { ProposalForm } from "../form";
import { ProposalView } from "../proposal-view";
import { ClaudeButton } from "./claude-button";
import { SectionControls } from "./section-controls";

// Seconds. Applies to the actions that call Claude, which run from this page.
export const maxDuration = 200;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
};

export default async function ProposalPage({ params, searchParams }: Props) {
  const { role } = await requireUser();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();

  const [proposal] = await getDb().select().from(proposals).where(eq(proposals.id, id));
  if (!proposal) notFound();

  const { intake, supportingMaterial, status, createdAt } = proposal;
  const canEdit = role === "salesperson" && status === "draft";

  if (canEdit && (await searchParams).edit) {
    return (
      <main className="page">
        <Link href={`/proposals/${id}`} className="back">← Cancel</Link>
        <div className="title-row"><h1>Edit proposal for {intake.company_name}</h1></div>
        <ProposalForm action={updateProposal.bind(null, id)} intake={intake} supportingMaterial={supportingMaterial} />
      </main>
    );
  }

  const current = await loadSections(id);
  const document =
    current &&
    assembleProposal(intake, {
      introduction: current.introduction.content,
      project_scope: current.project_scope.content,
      recommended_approach: current.recommended_approach.content,
      deliverables: current.deliverables.content,
    });
  const gaps = document ? findGaps(document) : [];
  const generating =
    proposal.generationStartedAt !== null && Date.now() - proposal.generationStartedAt.getTime() < GENERATION_CLAIM_MS;
  const canRevise = canEdit && current !== null && !generating;
  const changesLeft = canRevise ? await claudeChangesLeft(id) : 0;
  const outdated = canRevise ? outdatedSections(current, intake, supportingMaterial) : [];
  const controls = canRevise
    ? (key: SectionKey) => (
        <SectionControls
          label={SECTION_LABELS[key]}
          content={current[key].content}
          versionId={current[key].id}
          changesLeft={changesLeft}
          edit={editSection.bind(null, id, key)}
          revise={reviseSection.bind(null, id, key)}
        />
      )
    : undefined;

  const missing = missingFields(intake);
  const facts = FIELDS.filter((field) => field.type !== "textarea");
  const sections = FIELDS.filter((field) => field.type === "textarea" && intake[field.key]);

  return (
    <main className="page">
      <Link href="/proposals" className="back">← All proposals</Link>
      <div className="title-row">
        <div>
          <h1>Proposal for {intake.company_name}</h1>
          <div className="meta">
            <span className={`badge ${status}`}>{formatStatus(status)}</span>
            <span>Created {formatDate(createdAt)}</span>
          </div>
        </div>
        {canEdit && <Link href={`/proposals/${id}?edit=1`} className="button">Edit</Link>}
      </div>

      {document ? (
        <>
          {gaps.length > 0 && (
            <section className="notice">
              <p>{gaps.length === 1 ? "1 gap needs" : `${gaps.length} gaps need`} input before this can be approved</p>
              {canRevise && (
                <ul>
                  <li>Timeline and pricing: add them to the intake with Edit. They fill in by themselves.</li>
                  <li>Gaps in a section: add the detail to the intake, then update the section, or type it in with Edit text.</li>
                </ul>
              )}
            </section>
          )}
          {generating && <p role="status">Claude is revising this proposal. Reload the page in a minute to see it.</p>}
          {outdated.length > 0 && (
            <section className="notice">
              <p>
                {outdated.some((key) => !current?.[key].inputHash) ? "The intake may have changed" : "The intake changed"} since
                this was written: {outdated.map((key) => SECTION_LABELS[key]).join(", ")}
              </p>
              {changesLeft > 0 ? (
                <ClaudeButton
                  action={updateOutdatedSections.bind(null, id)}
                  label={outdated.length === 1 ? `Update ${SECTION_LABELS[outdated[0]]}` : `Update ${outdated.length} sections`}
                  pendingLabel="Updating..."
                />
              ) : (
                <p>This proposal has no Claude changes left.</p>
              )}
              <div>If a section is still right, open Edit text and save it to clear this notice.</div>
            </section>
          )}
          <ProposalView document={document} controls={controls} />
        </>
      ) : generating ? (
        <p role="status">This proposal is being generated. Reload the page in a minute to see it.</p>
      ) : (
        canEdit && (
          <ClaudeButton action={generateProposal.bind(null, id)} label="Generate proposal" pendingLabel="Generating..." />
        )
      )}

      <h2 className="subheading">Intake details</h2>
      {missing.length > 0 && (
        <section className="notice">
          <p>Missing optional information</p>
          <ul>{missing.map((field) => <li key={field.key}>{field.label}</li>)}</ul>
        </section>
      )}

      <div className="panel">
        <dl className="facts">
          {facts.map((field) => (
            <div key={field.key}>
              <dt>{field.label}</dt>
              <dd>{field.type === "date" ? formatDate(new Date(intake[field.key])) : intake[field.key]}</dd>
            </div>
          ))}
        </dl>
        {sections.map((field) => (
          <section key={field.key} className="section">
            <h2>{field.label}</h2>
            <p>{intake[field.key]}</p>
          </section>
        ))}
        <section className="section">
          <h2>Supporting material</h2>
          <p>{supportingMaterial ?? "None"}</p>
        </section>
      </div>
    </main>
  );
}
