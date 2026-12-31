"use client";

import { unstable_rethrow } from "next/navigation";
import { startTransition, useActionState, useState, type ChangeEvent, type FormEvent } from "react";
import { FORM_FIELDS, SUPPORTING_MAX, type Intake } from "@/lib/intake-fields";
import type { FormState } from "./actions";

type Props = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  preparedBy: string;
  intake?: Intake;
  supportingMaterial?: string | null;
};

const errorStyle = { color: "#c00" };
const inputStyle = { display: "block", width: "100%", boxSizing: "border-box", font: "inherit", marginTop: "0.25rem" } as const;

export function ProposalForm({ action, preparedBy, intake, supportingMaterial }: Props) {
  const [state, submit, pending] = useActionState(async (previous: FormState, formData: FormData) => {
    try {
      return await action(previous, formData);
    } catch (error) {
      unstable_rethrow(error); // Redirects also arrive as errors.
      return { message: "Could not reach the server. Your text is still here; please try again.", errors: {} };
    }
  }, null);
  const [supporting, setSupporting] = useState(supportingMaterial ?? "");
  const [fileError, setFileError] = useState("");

  // Submitting this way, not with <form action>, stops React clearing the form.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    formData.set("time_zone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    startTransition(() => submit(formData));
  }

  // The file's text goes into the box, so it can be reviewed before saving.
  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setFileError("");
    try {
      if (!/\.(txt|md)$/i.test(file.name)) throw new Error("Choose a .txt or .md file.");
      const tooLong = `Adding ${file.name} would go over ${SUPPORTING_MAX.toLocaleString("en")} characters.`;
      if (file.size > SUPPORTING_MAX * 4) throw new Error(tooLong);

      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        if (text.includes("\0")) throw new Error();
      } catch {
        throw new Error(`${file.name} could not be read as text.`);
      }
      const combined = [supporting.trim(), text.replace(/\r\n?/g, "\n").trim()].filter(Boolean).join("\n\n");
      if (combined.length > SUPPORTING_MAX) throw new Error(tooLong);
      setSupporting(combined);
    } catch (error) {
      setFileError((error as Error).message);
    } finally {
      input.value = "";
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate style={{ display: "grid", gap: "1rem", maxWidth: "40rem" }}>
      <p style={{ margin: 0, overflowWrap: "anywhere" }}>
        Prepared by <strong>{preparedBy}</strong>. The client will see this name. Fields marked * are required.
      </p>

      {FORM_FIELDS.map(({ key, label, type, required }) => {
        const error = state?.errors[key];
        const props = {
          id: key,
          name: key,
          defaultValue: intake?.[key],
          "aria-required": required,
          "aria-invalid": !!error,
          "aria-describedby": error ? `${key}-error` : undefined,
          style: inputStyle,
        };
        return (
          <div key={key}>
            <label htmlFor={key}>{label}{required && " *"}</label>
            {type === "textarea" ? <textarea rows={4} {...props} /> : <input type={type} {...props} />}
            {error && <div id={`${key}-error`} style={errorStyle}>{error}</div>}
          </div>
        );
      })}

      <div>
        <label htmlFor="supporting_material">Supporting material</label>
        <textarea
          id="supporting_material"
          name="supporting_material"
          rows={8}
          value={supporting}
          onChange={(event) => setSupporting(event.target.value)}
          aria-describedby="supporting-count"
          style={inputStyle}
        />
        <div id="supporting-count" style={supporting.length > SUPPORTING_MAX ? errorStyle : undefined}>
          {supporting.length.toLocaleString("en")} / {SUPPORTING_MAX.toLocaleString("en")} characters
        </div>
        <label>
          Add text from a .txt or .md file:{" "}
          <input type="file" accept=".txt,.md" onChange={onFile} />
        </label>
        {(fileError || state?.errors.supporting_material) && (
          <div role="alert" style={errorStyle}>{fileError || state?.errors.supporting_material}</div>
        )}
      </div>

      <button type="submit" disabled={pending}>{pending ? "Saving..." : "Save draft"}</button>
      <div role="alert" style={{ ...errorStyle, minHeight: "1.5rem" }}>{!pending && state?.message}</div>
    </form>
  );
}
