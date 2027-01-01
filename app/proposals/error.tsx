"use client";

export default function ProposalsError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main className="page">
      <h1>Something went wrong</h1>
      <p>We could not load this page. Please try again.</p>
      <button className="button" onClick={() => retry()}>Try again</button>
    </main>
  );
}
