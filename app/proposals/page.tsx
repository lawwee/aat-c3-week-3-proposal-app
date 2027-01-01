import { and, desc, eq, inArray, sql } from "drizzle-orm";
import Link from "next/link";
import { getDb } from "@/db";
import { events, proposals } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { latestAttempt } from "@/lib/delivery";
import { formatDate, formatReference, formatStatus } from "@/lib/format";
import { listVersion } from "@/lib/version";
import { LiveUpdates } from "./live-updates";

type Row = { id: string; company: string; client: string; status: string; date: Date | null };

const columns = {
  id: proposals.id,
  company: sql<string>`${proposals.intake} ->> 'company_name'`,
  client: sql<string>`${proposals.intake} ->> 'client_name'`,
  status: proposals.status,
};

export default async function ProposalsPage() {
  const { role } = await requireUser();
  const db = getDb();
  const version = await listVersion();
  const all = await db
    .select({ ...columns, date: proposals.createdAt })
    .from(proposals)
    .orderBy(desc(proposals.createdAt));

  // Sends that need someone to check whether the email went out.
  const sending = all.filter(({ status }) => status === "sending").map(({ id }) => id);
  const attempts =
    sending.length > 0
      ? await db
          .select({ id: events.id, type: events.type, createdAt: events.createdAt, proposalId: events.proposalId })
          .from(events)
          .where(and(inArray(events.proposalId, sending), inArray(events.type, ["send_started", "send_unconfirmed"])))
          .orderBy(desc(events.id))
      : [];
  const unconfirmed = sending.filter((id) => latestAttempt(attempts.filter(({ proposalId }) => proposalId === id))?.unconfirmed);

  const submittedAt = sql`max(${events.createdAt})`.mapWith(events.createdAt);
  const waiting =
    role === "approver"
      ? await db
          .select({ ...columns, date: submittedAt })
          .from(proposals)
          .leftJoin(events, and(eq(events.proposalId, proposals.id), eq(events.type, "submitted")))
          .where(eq(proposals.status, "pending_approval"))
          .groupBy(proposals.id)
          .orderBy(submittedAt)
      : null;

  return (
    <main className="page">
      <LiveUpdates version={version} />
      <div className="title-row">
        <h1>Proposals</h1>
        {role === "salesperson" && <Link href="/proposals/new" className="button">New proposal</Link>}
      </div>
      {waiting && (
        <>
          <h2 className="subheading">Waiting for your approval</h2>
          <ProposalTable rows={waiting} dateLabel="Submitted" empty="Nothing is waiting for approval." />
          <h2 className="subheading">All proposals</h2>
        </>
      )}
      <ProposalTable rows={all} dateLabel="Created" empty="No proposals yet." unconfirmed={unconfirmed} />
    </main>
  );
}

type TableProps = { rows: Row[]; dateLabel: string; empty: string; unconfirmed?: string[] };

function ProposalTable({ rows, dateLabel, empty, unconfirmed = [] }: TableProps) {
  return (
    <div className="panel">
      {rows.length === 0 ? (
        <div className="empty">{empty}</div>
      ) : (
        <table className="list">
          <thead>
            <tr><th>Company</th><th>Status</th><th>{dateLabel}</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <Link href={`/proposals/${row.id}`}>{row.company}</Link>
                  <div className="hint">{row.client} · Ref {formatReference(row.id)}</div>
                </td>
                <td><span className={`badge ${row.status}`}>{unconfirmed.includes(row.id) ? "Delivery unconfirmed" : formatStatus(row.status)}</span></td>
                <td>{row.date && formatDate(row.date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
