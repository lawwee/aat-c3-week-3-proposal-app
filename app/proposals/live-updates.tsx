"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useState } from "react";

const CHECK_MS = 4000;
const NOTE_MS = 6000;

// How many of this page's own actions are running. They refresh the page
// themselves, so checks wait until they finish.
let running = 0;
export async function trackAction<T>(action: () => Promise<T>) {
  running++;
  try {
    return await action();
  } finally {
    running--;
  }
}

// Refreshes the page when someone else changes what it shows. `version` is the
// one this page was rendered from.
export function LiveUpdates({ version, proposalId }: { version: string; proposalId?: string }) {
  const router = useRouter();
  const [note, setNote] = useState<"updated" | "waiting" | null>(null);

  useEffect(() => {
    let stopped = false;
    let checking = false;
    let shown = version;

    async function check() {
      if (document.hidden || checking || running > 0) return;
      checking = true;
      let latest: string | null = null;
      try {
        const response = await fetch(`/api/version${proposalId ? `?proposal=${proposalId}` : ""}`, { cache: "no-store" });
        if (response.ok) latest = (await response.json()).version;
      } catch {
        // Offline or signed out. The next check tries again.
      }
      checking = false;
      if (stopped || running > 0 || !latest || latest === shown) return;
      // Never refresh under an open form: typed text could be lost.
      if (document.querySelector(".section-form")) return setNote("waiting");
      shown = latest;
      startTransition(() => {
        router.refresh();
        setNote("updated");
      });
    }

    setNote((current) => (current === "waiting" ? null : current));
    const timer = setInterval(check, CHECK_MS);
    // Browsers pause hidden tabs, so check as soon as the tab is shown again.
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [version, proposalId, router]);

  useEffect(() => {
    if (note !== "updated") return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note, version]);

  return (
    <div role="status" className="live-note">
      {note === "updated" && <span>This page was just updated.</span>}
      {note === "waiting" && <span>Something changed on this proposal. Save or cancel what you have open to see it.</span>}
    </div>
  );
}
