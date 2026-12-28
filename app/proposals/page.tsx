import { desc, sql } from "drizzle-orm";
import Link from "next/link";
import { getDb } from "@/db";
import { proposals } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { formatDate, formatStatus } from "@/lib/format";

export default async function ProposalsPage() {
  const { role } = await requireUser();
  const rows = await getDb()
    .select({
      id: proposals.id,
      company: sql<string>`${proposals.intake} ->> 'company_name'`,
      status: proposals.status,
      createdAt: proposals.createdAt,
    })
    .from(proposals)
    .orderBy(desc(proposals.createdAt));

  return (
    <main className="page">
      <div className="title-row">
        <h1>Proposals</h1>
        {role === "salesperson" && <Link href="/proposals/new" className="button">New proposal</Link>}
      </div>
      <div className="panel">
        {rows.length === 0 ? (
          <div className="empty">No proposals yet.</div>
        ) : (
          <table className="list">
            <thead>
              <tr><th>Company</th><th>Status</th><th>Created</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td><Link href={`/proposals/${row.id}`}>{row.company}</Link></td>
                  <td><span className={`badge ${row.status}`}>{formatStatus(row.status)}</span></td>
                  <td>{formatDate(row.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
