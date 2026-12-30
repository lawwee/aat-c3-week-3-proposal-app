"use client";

import { useState } from "react";
import type { SectionKey } from "@/lib/prompt";
import { useAction } from "./use-action";

type Props = {
  sections: { key: SectionKey; label: string; change: string }[];
  // Left out for people who can only read the reminder.
  confirm?: (keys: SectionKey[]) => Promise<string | null>;
  update?: (keys: SectionKey[]) => Promise<string | null>;
};

// Sections that might mention a changed detail. Never blocks submission.
export function WorthReadingPanel({ sections, confirm, update }: Props) {
  const [updating, setUpdating] = useState(false);
  const { error, pending, run } = useAction();
  const keys = sections.map(({ key }) => key);

  function start(action: (keys: SectionKey[]) => Promise<string | null>, isUpdate: boolean) {
    setUpdating(isUpdate);
    run(() => action(keys));
  }

  return (
    <section className="notice info">
      <p>Worth a quick read</p>
      <ul>
        {sections.map(({ key, label, change }) => (
          <li key={key}><strong>{label}</strong>: {change} after this was written.</li>
        ))}
      </ul>
      <div>This is only a reminder. It does not block submission or approval.</div>
      {confirm && (
        <div className="section-controls">
          <button type="button" className="button secondary" disabled={pending} onClick={() => start(confirm, false)}>
            {pending && !updating ? "Saving..." : "No changes needed"}
          </button>
          {update && (
            <button type="button" className="button secondary" disabled={pending} onClick={() => start(update, true)}>
              {pending && updating ? "Updating..." : `Update ${sections.length === 1 ? sections[0].label : `these ${sections.length}`} with Claude`}
            </button>
          )}
        </div>
      )}
      <div role="status">{pending && updating && "Claude is writing. This can take a minute or two."}</div>
      <div role="alert" className="error">{error}</div>
    </section>
  );
}
