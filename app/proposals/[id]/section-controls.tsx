"use client";

import { useState, type FormEvent } from "react";
import { INSTRUCTION_MAX, SECTION_MAX } from "@/lib/limits";
import { useAction } from "./use-action";

type Props<T> = {
  label: string;
  content: string;
  // What the edit started from: a version id, or the text itself.
  base: T;
  edit: (base: T, text: string) => Promise<string | null>;
  maxLength?: number;
  hint?: string;
  placeholder?: string;
  // The wording used unless someone replaces it.
  standard?: string;
  // Left out for sections Claude does not write.
  revise?: (instruction: string) => Promise<string | null>;
  changesLeft?: number;
};

export function SectionControls<T extends number | string>({
  label, content, base, edit, maxLength = SECTION_MAX, hint, placeholder, standard, revise, changesLeft = 0,
}: Props<T>) {
  // Keeps what the edit started from, even if the page refreshes.
  const [open, setOpen] = useState<{ mode: "edit" | "revise"; base: T } | null>(null);
  const [text, setText] = useState("");
  const { error, pending, run, clearError } = useAction();

  function show(mode: "edit" | "revise") {
    setOpen({ mode, base });
    setText(mode === "edit" ? content : "");
    clearError();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!open) return;
    run(
      async () => (open.mode === "edit" ? edit(open.base, text) : (revise?.(text) ?? null)),
      () => setOpen(null),
    );
  }

  if (!open) {
    return (
      <div className="section-controls">
        <button type="button" aria-label={`Edit text: ${label}`} onClick={() => show("edit")}>Edit text</button>
        {revise && changesLeft > 0 && (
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
          rows={editing && maxLength === SECTION_MAX ? 10 : 3}
          maxLength={editing ? maxLength : INSTRUCTION_MAX}
          placeholder={editing ? placeholder : "For example: make it shorter and mention the handover session"}
          value={text}
          readOnly={pending}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <p className="hint">
        {editing
          ? (hint ?? 'Start each bullet with "- ". Leave a blank line between paragraphs.')
          : `Other sections stay as they are. ${changesLeft} Claude ${changesLeft === 1 ? "change" : "changes"} left on this proposal.`}
      </p>
      <div className="section-controls">
        <button type="submit" className="button" disabled={pending || !text.trim()}>
          {editing ? (pending ? "Saving..." : "Save text") : pending ? "Revising..." : "Revise"}
        </button>
        {editing && standard && text !== standard && (
          <button type="button" disabled={pending} onClick={() => setText(standard)}>Use standard wording</button>
        )}
        <button type="button" disabled={pending} onClick={() => setOpen(null)}>Cancel</button>
      </div>
      <div role="alert" className="error">{error}</div>
    </form>
  );
}
