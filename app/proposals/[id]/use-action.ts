"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { trackAction } from "../live-updates";

// Runs a server action that returns a message to show, or null on success.
export function useAction() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<string | null>, onSuccess?: () => void) {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      let message: string | null;
      try {
        message = await trackAction(action);
      } catch (error) {
        unstable_rethrow(error); // Redirects also arrive as errors.
        message = "Lost the connection to the server. Copy any text you typed, then reload the page to see whether it worked.";
      }
      startTransition(() => {
        setError(message);
        if (!message) onSuccess?.();
      });
    });
  }

  return { error: pending ? null : error, pending, run, clearError: () => setError(null) };
}
