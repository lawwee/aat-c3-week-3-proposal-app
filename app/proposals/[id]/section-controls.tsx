"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { INSTRUCTION_MAX, SECTION_MAX } from "@/lib/limits";

type Props = {
  label: string;
  content: string;
  versionId: number;
  changesLeft: number;
  edit: (versionId: number, text: string) => Promise<string | null>;
  revise: (instruction: string) => Promise<string | null>;
};

export function SectionControls({ label, content, versionId, changesLeft, edit, revise }: Props) {
  // Keeps the version the edit started from, even if the page refreshes.
  const [open, setOpen] = useState<{ mode: "edit" | "revise"; versionId: number } | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function show(mode: "edit" | "revise") {
    setOpen({ mode, versionId });
    setText(mode === "edit" ? content : "");
    setError(null);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!open || pending) return;
    setError(null);
    startTransition(async () => {
      let message: string | null;
      try {
        message = await (open.mode === "edit" ? edit(open.versionId, text) : revise(text));
      } catch (error) {
        unstable_rethrow(error); // Redirects also arrive as errors.
        message = "Lost the connection to the server. Copy your text, then reload the page to see whether it was saved.";
      }
      startTransition(() => {
        setError(message);
        if (!message) setOpen(null);
      });
    });
  }

  if (!open) {
    return (
      <div className="section-controls">
        <button type="button" aria-label={`Edit text: ${label}`} onClick={() => show("edit")}>Edit text</button>
        {changesLeft > 0 && (
          <button type="button" aria-label={`Ask Claude to revise: ${label}`} onClick={() => show("revise")}>
            Ask Claude to revise
          </button>
        )}
      </div>
    );
  }

  const editing = open.mode === "edit";
  return (
    <form className="section-form" onSubmit={onSubmit}>
      <label>
        {editing ? `Edit ${label}` : `What should Claude change in ${label}?`}
        <textarea
          autoFocus
          required
          rows={editing ? 10 : 3}
          maxLength={editing ? SECTION_MAX : INSTRUCTION_MAX}
          placeholder={editing ? undefined : "For example: make it shorter and mention the handover session"}
          value={text}
          readOnly={pending}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <p className="hint">
        {editing
          ? 'Start each bullet with "- ". Leave a blank line between paragraphs.'
          : `Other sections stay as they are. ${changesLeft} Claude ${changesLeft === 1 ? "change" : "changes"} left on this proposal.`}
      </p>
      <div className="section-controls">
        <button type="submit" className="button" disabled={pending || !text.trim()}>
          {editing ? (pending ? "Saving..." : "Save text") : pending ? "Revising..." : "Revise"}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(null)}>Cancel</button>
      </div>
      <div role="alert" className="error">{!pending && error}</div>
    </form>
  );
}
