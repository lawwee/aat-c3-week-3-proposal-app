import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createProposal } from "../actions";
import { ProposalForm } from "../form";

export default async function NewProposalPage() {
  const { name } = await requireRole("salesperson");
  return (
    <main className="page">
      <Link href="/proposals" className="back">← All proposals</Link>
      <div className="title-row"><h1>New proposal</h1></div>
      <ProposalForm action={createProposal} preparedBy={name} />
    </main>
  );
}
