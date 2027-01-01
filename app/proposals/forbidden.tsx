import Link from "next/link";

// Shown when requireRole in lib/auth.ts refuses the person's role.
export default function Forbidden() {
  return (
    <main className="page">
      <h1>You cannot open this page</h1>
      <p>Your role does not have access to it. To use the other role, log out and sign in again.</p>
      <Link href="/proposals" className="button">All proposals</Link>
    </main>
  );
}
