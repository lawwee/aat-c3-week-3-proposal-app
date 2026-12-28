import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { proposals } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { formatDate, formatStatus } from "@/lib/format";
import { FIELDS, missingFields } from "@/lib/intake-fields";
import { updateProposal } from "../actions";
import { ProposalForm } from "../form";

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
