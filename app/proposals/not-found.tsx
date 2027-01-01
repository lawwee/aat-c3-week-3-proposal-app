import Link from "next/link";

// For staff. Not in app/, because Next.js would also send it to client pages.
export default function NotFound() {
  return (
    <main className="page">
      <h1>Page not found</h1>
      <p>This page or proposal does not exist. Check the link, or find it in the list.</p>
      <Link href="/proposals" className="button">All proposals</Link>
    </main>
  );
}
