"use client";

import { useState } from "react";
import type { SectionKey } from "@/lib/prompt";
import { useAction } from "./use-action";

type Props = {
  sections: { key: SectionKey; label: string; change: string }[];
  // Sections in the "Worth a quick read" note, which can join the same update.
  worthReading: SectionKey[];
  changesLeft: number;
  confirm: (keys: SectionKey[]) => Promise<string | null>;
  update: (keys: SectionKey[]) => Promise<string | null>;
};

export function OutdatedPanel({ sections, worthReading, changesLeft, confirm, update }: Props) {
  const [ticked, setTicked] = useState<SectionKey[]>([]);
  const [running, setRunning] = useState<"confirm" | "update" | null>(null);
  const { error, pending, run } = useAction();

  const keys = sections.map(({ key }) => key);
  const accurate = keys.filter((key) => ticked.includes(key));
  const rest = keys.filter((key) => !ticked.includes(key));

  function toggle(key: SectionKey) {
    setTicked(ticked.includes(key) ? ticked.filter((other) => other !== key) : [...ticked, key]);
  }

  return (
    <section className="notice">
      <p>The intake changed after {sections.length === 1 ? "this section was" : "these sections were"} written</p>
      <ul className="outdated">
        {sections.map(({ key, label, change }) => (
          <li key={key}>
            <span><strong>{label}</strong>: {change}</span>
            <label>
              <input type="checkbox" checked={ticked.includes(key)} disabled={pending} onChange={() => toggle(key)} />
              Still accurate<span className="visually-hidden">: {label}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="section-controls">
        <button
          type="button"
          className="button"
          disabled={pending || accurate.length === 0}
          onClick={() => {
            setRunning("confirm");
            run(() => confirm(accurate), () => setTicked([]));
          }}
        >
          {pending && running === "confirm" ? "Confirming..." : "Confirm ticked sections"}
        </button>
        {changesLeft > 0 && (
          <button
            type="button"
            className="button"
            disabled={pending || rest.length === 0}
            onClick={() => {
              setRunning("update");
              run(() => update(rest));
            }}
          >
            {pending && running === "update"
              ? "Updating..."
              : sections.length === 1
                ? `Update ${sections[0].label} with Claude`
                : `Update ${rest.length} unticked ${rest.length === 1 ? "section" : "sections"} with Claude`}
          </button>
        )}
        {changesLeft > 0 && worthReading.length > 0 && rest.length > 0 && !pending && (
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setRunning("update");
              run(() => update([...rest, ...worthReading]));
            }}
          >
            {`Update ${rest.length + worthReading.length} sections, including ${worthReading.length} below`}
          </button>
        )}
      </div>
      {changesLeft === 0 && <div>This proposal has no Claude changes left. Use Edit text instead.</div>}
      <div role="status">{pending && running === "update" && "Claude is writing. This can take a minute or two."}</div>
      <div role="alert" className="error">{error}</div>
    </section>
  );
}
