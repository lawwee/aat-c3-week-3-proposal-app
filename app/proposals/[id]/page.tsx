import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { events, sectionVersions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { formatDate, formatDateTime, formatStatus } from "@/lib/format";
import { FIELDS, missingFields } from "@/lib/intake-fields";
import type { SectionKey } from "@/lib/prompt";
import {
  SECTION_LABELS,
  assembleProposal,
  changedFields,
  checkSections,
  currentTexts,
  describeChange,
  proposalFingerprint,
  sectionInputs,
  submissionProblems,
} from "@/lib/proposal";
import { claudeChangesLeft, isClaimed, loadProposal, loadSections } from "@/lib/section-store";
import { canStart, isEditable } from "@/lib/status";
import {
  confirmSections,
  editSection,
  generateProposal,
  restoreSection,
  reviseSection,
  updateOutdatedSections,
  updateProposal,
} from "../actions";
import { approveProposal, reopenProposal, requestChanges, submitProposal, withdrawApproval } from "../approval-actions";
import { EventHistory } from "../event-history";
import { ProposalForm } from "../form";
import { ProposalView } from "../proposal-view";
import { ApprovalPanel, type ApprovalAction } from "./approval-panel";
import { ClaudeButton } from "./claude-button";
import { OutdatedPanel } from "./outdated-panel";
import { SectionControls } from "./section-controls";
import { VersionList } from "./version-list";
import { WorthReadingPanel } from "./worth-reading-panel";

// Seconds. Applies to the actions that call Claude, which run from this page.
export const maxDuration = 200;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
};

const SENT_BACK: Record<string, string> = {
  changes_requested: "Changes requested by the approver",
  approval_withdrawn: "Approval withdrawn by the approver",
  reopened: "Reopened for editing by the salesperson",
};

export default async function ProposalPage({ params, searchParams }: Props) {
  const { role } = await requireUser();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();

  const proposal = await loadProposal(id);
  if (!proposal) notFound();

  const { intake, supportingMaterial, status, createdAt, approvedSnapshot } = proposal;
  const canEdit = role === "salesperson" && isEditable(status);

  if (canEdit && (await searchParams).edit) {
    return (
      <main className="page">
        <Link href={`/proposals/${id}`} className="back">← Cancel</Link>
        <div className="title-row"><h1>Edit proposal for {intake.company_name}</h1></div>
        <ProposalForm action={updateProposal.bind(null, id)} intake={intake} supportingMaterial={supportingMaterial} />
      </main>
    );
  }

  const [current, history, versions] = await Promise.all([
    loadSections(id),
    getDb().select().from(events).where(eq(events.proposalId, id)).orderBy(desc(events.id)),
    getDb().select().from(sectionVersions).where(eq(sectionVersions.proposalId, id)).orderBy(desc(sectionVersions.id)),
  ]);
  // Once approved, show exactly what was approved.
  const document = approvedSnapshot?.document ?? (current && assembleProposal(intake, currentTexts(current)));
  const generating = isClaimed(proposal);
  const canRevise = canEdit && current !== null && !generating;
  const changesLeft = canRevise ? await claudeChangesLeft(id) : 0;

  const inputs = sectionInputs(intake, supportingMaterial);
  const checks = current ? checkSections(current, inputs) : [];
  const outdated = checks.filter(({ state }) => state === "outdated");
  const confirmed = checks.filter(({ state }) => state === "confirmed");
  const problems = isEditable(status) && current ? submissionProblems(intake, supportingMaterial, current) : [];
  const fingerprint = current ? proposalFingerprint(intake, supportingMaterial, current) : "";
  const worthReading = checks.filter(({ state, worthChecking }) => state !== "outdated" && worthChecking.length > 0);
  // The comment that sent the proposal back to the salesperson, if there is one.
  const sentBack = history.find(({ type }) => type in SENT_BACK);
  const feedback = isEditable(status) && sentBack?.comment ? sentBack : null;

  const actions: ApprovalAction[] = [];
  if (canRevise) {
    actions.push({
      label: "Submit for approval",
      pendingLabel: "Submitting...",
      action: submitProposal.bind(null, id, fingerprint),
      disabled: problems.length > 0,
    });
  }
  if (role === "approver" && canStart("approve", status)) {
    actions.push(
      { label: "Approve", pendingLabel: "Approving...", action: approveProposal.bind(null, id, fingerprint) },
      {
        label: "Request changes",
        pendingLabel: "Sending...",
        action: requestChanges.bind(null, id, fingerprint),
        comment: { label: "What should the salesperson change?", required: true },
        hint: "The salesperson will see this comment.",
      },
    );
  }
  if (role === "salesperson" && canStart("reopen", status)) {
    actions.push({
      label: "Reopen for editing",
      pendingLabel: "Reopening...",
      action: reopenProposal.bind(null, id),
      comment: { label: "Why are you reopening it?", required: false },
      hint: "This removes the approval. The proposal will need to be approved again.",
    });
  }
  if (role === "approver" && canStart("withdraw", status)) {
    actions.push({
      label: "Withdraw approval",
      pendingLabel: "Withdrawing...",
      action: withdrawApproval.bind(null, id),
      comment: { label: "Why are you withdrawing approval?", required: true },
      hint: "The salesperson will see this comment. The proposal will need to be approved again.",
    });
  }

  const controls = canRevise
    ? (key: SectionKey) => {
        const older = versions.filter((version) => version.key === key && version.id !== current[key].id);
        return (
          <>
            <SectionControls
              label={SECTION_LABELS[key]}
              content={current[key].content}
              versionId={current[key].id}
              changesLeft={changesLeft}
              edit={editSection.bind(null, id, key)}
              revise={reviseSection.bind(null, id, key)}
            />
            {older.length > 0 && (
              <VersionList
                label={SECTION_LABELS[key]}
                versions={older.map((version) => ({
                  id: version.id,
                  content: version.content,
                  written: formatDateTime(version.createdAt),
                  outdated: !version.inputs || changedFields(key, version.inputs, inputs).length > 0,
                }))}
                restore={restoreSection.bind(null, id, key, current[key].id)}
              />
            )}
          </>
        );
      }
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

      {feedback && (
        <section className="notice">
          <p>{SENT_BACK[feedback.type]}</p>
          <blockquote>{feedback.comment}</blockquote>
        </section>
      )}

      {document ? (
        <>
          {problems.length > 0 && (
            <section className="notice">
              <p>Before this can be submitted for approval</p>
              <ul>{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
              {canRevise && (
                <div>
                  Add missing timeline or pricing with Edit, and it fills in by itself. For anything missing inside a section,
                  add it with Edit and then update the section, or type it in with Edit text.
                </div>
              )}
            </section>
          )}
          {generating && <p role="status">Claude is revising this proposal. Reload the page in a minute to see it.</p>}
          {canRevise && outdated.length > 0 && (
            <OutdatedPanel
              sections={outdated.map(({ key, changed }) => ({ key, label: SECTION_LABELS[key], change: describeChange(changed) }))}
              worthReading={worthReading.map(({ key }) => key)}
              changesLeft={changesLeft}
              confirm={confirmSections.bind(null, id, fingerprint)}
              update={updateOutdatedSections.bind(null, id)}
            />
          )}
          {worthReading.length > 0 && (
            <WorthReadingPanel
              sections={worthReading.map(({ key, worthChecking }) => ({
                key,
                label: SECTION_LABELS[key],
                change: describeChange(worthChecking),
              }))}
              confirm={canRevise ? confirmSections.bind(null, id, fingerprint) : undefined}
              // While something is outdated, the panel above offers one update for both.
              update={canRevise && changesLeft > 0 && outdated.length === 0 ? updateOutdatedSections.bind(null, id) : undefined}
            />
          )}
          {confirmed.length > 0 && (
            <section className="notice info">
              <p>Confirmed without changes</p>
              <ul>
                {confirmed.map(({ key, changed, confirmation }) => (
                  <li key={key}>
                    <strong>{SECTION_LABELS[key]}</strong>: {describeChange(changed)}.
                    {confirmation && ` ${formatStatus(confirmation.actor)} confirmed it is still accurate, ${formatDateTime(confirmation.createdAt)}.`}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {actions.length > 0 && <ApprovalPanel key={status} actions={actions} />}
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

      <EventHistory items={history} />
    </main>
  );
}
