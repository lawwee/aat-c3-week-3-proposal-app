"use client";

import { unstable_rethrow } from "next/navigation";
import { startTransition, useActionState } from "react";
import { trackAction } from "../live-updates";

type Props = {
  action: () => Promise<string | null>;
  label: string;
  pendingLabel: string;
};

export function ClaudeButton({ action, label, pendingLabel }: Props) {
  const [error, run, pending] = useActionState(async () => {
    try {
      return await trackAction(action);
    } catch (error) {
      unstable_rethrow(error); // Redirects also arrive as errors.
      return "Lost the connection to the server. Reload the page to see whether Claude finished.";
    }
  }, null);

  return (
    <div className="generate">
      <button type="button" className="button" disabled={pending} onClick={() => startTransition(run)}>
        {pending ? pendingLabel : label}
      </button>
      <div role="status">{pending && "Claude is writing. This can take a minute or two."}</div>
      <div role="alert" className="error">{!pending && error}</div>
    </div>
  );
}
