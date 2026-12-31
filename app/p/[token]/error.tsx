"use client";

// Shown to clients, so it says nothing about the cause.
export default function ClientPageError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main className="page">
      <strong>Koya Talent</strong>
      <h1>We could not open this proposal</h1>
      <p>Something went wrong on our side. Please try again in a few minutes.</p>
      <button className="button" onClick={() => retry()}>Try again</button>
    </main>
  );
}
