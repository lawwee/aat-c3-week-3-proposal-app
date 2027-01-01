import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { events, sectionVersions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { latestAttempt } from "@/lib/delivery";
import { clientEmail, emailSettings } from "@/lib/email";
import { formatActor, formatDate, formatDateTime, formatReference, formatStatus } from "@/lib/format";
import { FIELDS, missingFields } from "@/lib/intake-fields";
import type { SectionKey } from "@/lib/prompt";
import {
  SECTION_LABELS,
  assembleProposal,
  changedFields,
  checkSections,
  currentTexts,
  describeChange,
  detailKeySchema,
  detailText,
  formFingerprint,
  proposalFingerprint,
  sectionInputs,
  snapshotFingerprint,
  standardText,
  submissionProblems,
  type DetailKey,
} from "@/lib/proposal";
import { clientPath, isShared } from "@/lib/share";
import { claudeChangesLeft, isClaimed, loadProposal, loadSections } from "@/lib/section-store";
import { canStart, isEditable } from "@/lib/status";
import { proposalVersion } from "@/lib/version";
import {
  confirmSections,
  editDetail,
  editSection,
  generateProposal,
  restoreSection,
  reviseSection,
  updateOutdatedSections,
  updateProposal,
} from "../actions";
import { approveProposal, reopenProposal, requestChanges, submitProposal, withdrawApproval } from "../approval-actions";
import { checkForBounce, markNotSent, markSent, sendProposal } from "../delivery-actions";
import { EventHistory } from "../event-history";
import { ProposalForm } from "../form";
import { LiveUpdates } from "../live-updates";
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

// What the salesperson needs to know when editing a section Claude did not write.
const DETAIL_HELP: Record<DetailKey, { hint?: string; placeholder?: string }> = {
  proposed_solution: {},
  proposed_timeline: { hint: "The sentences around the timeline stay the same. This also updates the intake details.", placeholder: "For example: 6 weeks" },
  estimated_pricing: { hint: "The sentences around the price stay the same. This also updates the intake details.", placeholder: "For example: USD 4,500" },
  next_steps: { hint: "Leave a blank line between paragraphs. The sign-off is added for you." },
};

const SENT_BACK: Record<string, string> = {
  changes_requested: "Changes requested",
  approval_withdrawn: "Approval withdrawn",
  reopened: "Reopened for editing",
  bounced: "Bounced email found",
};

export default async function ProposalPage({ params, searchParams }: Props) {
  const { role } = await requireUser();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();

  // Read first: proposalVersion() depends on it.
  const history = await getDb().select().from(events).where(eq(events.proposalId, id)).orderBy(desc(events.id));
  const [proposal, current, versions] = await Promise.all([
    loadProposal(id),
    loadSections(id),
    getDb().select().from(sectionVersions).where(eq(sectionVersions.proposalId, id)).orderBy(desc(sectionVersions.id)),
  ]);
  if (!proposal) notFound();

  const { intake, supportingMaterial, status, createdAt, approvedSnapshot, shareToken } = proposal;
  const canEdit = role === "salesperson" && isEditable(status);

  if (canEdit && (await searchParams).edit) {
    return (
      <main className="page">
        <Link href={`/proposals/${id}`} className="back">← Cancel</Link>
        <div className="title-row"><h1>Edit proposal for {intake.company_name}</h1></div>
        <ProposalForm
          action={updateProposal.bind(null, id, formFingerprint(intake, supportingMaterial))}
          preparedBy={intake.salesperson_name}
          intake={intake}
          supportingMaterial={supportingMaterial}
        />
      </main>
    );
  }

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
  const creator = history.find(({ type }) => type === "proposal_created")?.actorName;
  const feedback = isEditable(status) && sentBack?.comment ? sentBack : null;

  const attempt = status === "sending" ? latestAttempt(history) : null;
  const settings = emailSettings();
  const appUrl = "missing" in settings ? null : settings.appUrl;
  // Why the last attempt failed, or was left unconfirmed.
  const problem = history.find(({ type }) => type === (status === "sending" ? "send_unconfirmed" : "send_failed") || type === "marked_failed" || type === "send_started");

  const actions: ApprovalAction[] = [];
  if (role === "salesperson" && approvedSnapshot && canStart("start_send", status)) {
    const email = appUrl && clientEmail(approvedSnapshot, intake.company_name, shareToken, appUrl);
    actions.push({
      label: status === "send_failed" ? "Try again" : "Send to client",
      pendingLabel: "Sending...",
      action: sendProposal.bind(null, id, snapshotFingerprint(approvedSnapshot)),
      confirm: email ? (
        <>
          <p><strong>Send this proposal to {email.name}?</strong></p>
          <dl className="email-check">
            <dt>To</dt><dd>{email.to}</dd>
            <dt>Subject</dt><dd>{email.subject}</dd>
            <dt>Link</dt><dd>{email.link}</dd>
          </dl>
          {["localhost", "127.0.0.1"].includes(appUrl.hostname) && (
            <p className="error">APP_URL points to this computer, so the client will not be able to open the link.</p>
          )}
        </>
      ) : undefined,
      hint: "Once it is sent, the proposal cannot be edited or reopened unless the email bounces.",
    });
  }
  if (role === "salesperson" && attempt?.unconfirmed) {
    actions.push(
      { label: "Mark as sent", pendingLabel: "Saving...", action: markSent.bind(null, id, attempt.id) },
      {
        label: "Mark as not sent",
        pendingLabel: "Saving...",
        action: markNotSent.bind(null, id, attempt.id),
        secondary: true,
        confirm: <p><strong>Are you sure the email is not in Gmail&apos;s Sent folder?</strong></p>,
        hint: "You will be able to send it again. If the first email did go out, the client will get it twice.",
      },
    );
  }
  if (role === "salesperson" && canStart("record_bounce", status)) {
    actions.push({
      label: "Check for a bounced email",
      pendingLabel: "Checking Gmail...",
      action: checkForBounce.bind(null, id),
      secondary: true,
    });
  }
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
    ? (key: SectionKey | DetailKey) => {
        const detail = detailKeySchema.safeParse(key).data;
        if (detail) {
          const content = detailText(intake, detail);
          return (
            <SectionControls
              label={SECTION_LABELS[detail]}
              content={content}
              base={content}
              edit={editDetail.bind(null, id, detail)}
              maxLength={FIELDS.find((field) => field.key === detail)?.max}
              standard={standardText(intake, detail)}
              {...DETAIL_HELP[detail]}
            />
          );
        }
        key = key as SectionKey;
        const older = versions.filter((version) => version.key === key && version.id !== current[key].id);
        return (
          <>
            <SectionControls
              label={SECTION_LABELS[key]}
              content={current[key].content}
              base={current[key].id}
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
      <LiveUpdates version={proposalVersion(proposal, history)} proposalId={id} />
      <Link href="/proposals" className="back">← All proposals</Link>
      <div className="title-row">
        <div>
          <h1>Proposal for {intake.company_name}</h1>
          <div className="meta">
            <span className={`badge ${status}`}>{attempt?.unconfirmed ? "Delivery unconfirmed" : formatStatus(status)}</span>
            <span>Created {creator && `by ${creator}, `}{formatDate(createdAt)}</span>
            <span>Ref {formatReference(id)}</span>
          </div>
        </div>
        {approvedSnapshot && isShared(status) && (
          <a href={clientPath(shareToken)} target="_blank" rel="noreferrer" className="button secondary">Open client page</a>
        )}
        {canEdit && <Link href={`/proposals/${id}?edit=1`} className="button">Edit</Link>}
      </div>

      {feedback && (
        <section className="notice">
          <p>{SENT_BACK[feedback.type]} by {feedback.actorName ?? `the ${feedback.actor}`}</p>
          <blockquote>{feedback.comment}</blockquote>
        </section>
      )}

      {status === "send_failed" && (
        <section className="notice">
          <p>The email was not sent</p>
          <div>{problem?.type === "send_failed" ? problem.comment : "It was marked as not sent."}</div>
        </section>
      )}
      {status === "sending" && !attempt?.unconfirmed && (
        <p role="status">This proposal is being sent. The result will appear here.</p>
      )}
      {attempt?.unconfirmed && (
        <section className="notice">
          <p>Delivery unconfirmed</p>
          <div>
            {problem?.type === "send_unconfirmed" ? problem.comment : "Sending stopped before a result was saved."} It will not be
            sent again automatically.
          </div>
          <div>
            {role === "salesperson" ? "Check" : "The salesperson needs to check"} the Sent folder in Gmail for an email to{" "}
            {approvedSnapshot?.clientEmail} with the subject &quot;Proposal for {approvedSnapshot?.companyName ?? intake.company_name}&quot;.
          </div>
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
                  Use Edit text under a section to fill in what it is missing. For missing goals, you can also add them with Edit and
                  let Claude update the introduction.
                </div>
              )}
            </section>
          )}
          {generating && <p role="status">Claude is revising this proposal. The new text will appear here.</p>}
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
                    {confirmation && ` ${formatActor(confirmation.actor, confirmation.actorName)} confirmed it is still accurate, ${formatDateTime(confirmation.createdAt)}.`}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {actions.length > 0 && <ApprovalPanel key={status} actions={actions} />}
          <ProposalView document={document} controls={controls} />
        </>
      ) : generating ? (
        <p role="status">This proposal is being generated. It will appear here when it is ready.</p>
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
