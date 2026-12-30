"use client";

import { useAction } from "./use-action";

type Props = {
  label: string;
  versions: { id: number; content: string; written: string; outdated: boolean }[];
  restore: (oldVersionId: number) => Promise<string | null>;
};

export function VersionList({ label, versions, restore }: Props) {
  const { error, pending, run } = useAction();
  return (
    <details className="versions">
      <summary>Previous versions ({versions.length})<span className="visually-hidden"> of {label}</span></summary>
      <ul>
        {versions.map(({ id, content, written, outdated }) => (
          <li key={id}>
            <div className="hint">{written}{outdated && ". Written for older intake details, so it will need updating or confirming."}</div>
            <p>{content}</p>
            <div className="section-controls">
              <button type="button" disabled={pending} onClick={() => run(() => restore(id))}>Restore this version</button>
            </div>
          </li>
        ))}
      </ul>
      <div role="alert" className="error">{error}</div>
    </details>
  );
}
