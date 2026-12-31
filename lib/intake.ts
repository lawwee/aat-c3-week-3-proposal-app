import { z } from "zod";
import { FIELDS, FORM_FIELDS, SUPPORTING_MAX, type FormIntake, type FormKey } from "./intake-fields";

// Browsers submit line breaks as \r\n. Converting them first keeps the
// character count the same as the one shown in the form.
const clean = (value: unknown) =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";

function text(label: string, max: number) {
  return z
    .string()
    .max(max, `${label} must be ${max.toLocaleString("en")} characters or fewer.`)
    .refine((value) => !value.includes("\0"), `${label} contains a character that cannot be saved.`);
}

function fieldSchema(field: (typeof FIELDS)[number], today: string) {
  let schema = text(field.label, field.max);
  if (field.required) schema = schema.min(1, `${field.label} is required.`);
  if (field.type !== "textarea") {
    schema = schema.refine((value) => !value.includes("\n"), `${field.label} must be on one line.`);
  }
  if (field.type === "email") {
    schema = schema.refine((value) => z.email().safeParse(value).success, "Enter a valid email address.");
  }
  if (field.type === "date") {
    schema = schema
      .refine((value) => z.iso.date().safeParse(value).success, "Enter a real date.")
      .refine((value) => value <= today, "Date of call cannot be in the future.");
  }
  // Empty optional fields become undefined, so they are not saved.
  return z.preprocess(clean, schema.transform((value) => value || undefined));
}

function intakeSchema(today: string) {
  return z.object({
    ...Object.fromEntries(FORM_FIELDS.map((field) => [field.key, fieldSchema(field, today)])),
    supporting_material: z.preprocess(
      clean,
      text("Supporting material", SUPPORTING_MAX).transform((value) => value || null),
    ),
  });
}

// Today where the user is. The server runs in UTC, which can be a day behind.
function todayIn(timeZone: unknown) {
  const format = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
  try {
    return format(typeof timeZone === "string" && timeZone ? timeZone : "UTC");
  } catch {
    return format("UTC");
  }
}

export type FieldErrors = Partial<Record<FormKey, string>>;

export function parseIntake(formData: FormData) {
  const keys = [...FORM_FIELDS.map((field) => field.key), "supporting_material"];
  const input = Object.fromEntries(keys.map((key) => [key, formData.get(key)]));
  const result = intakeSchema(todayIn(formData.get("time_zone"))).safeParse(input);
  if (!result.success) {
    const errors: FieldErrors = {};
    for (const issue of result.error.issues) {
      errors[issue.path[0] as FormKey] ??= issue.message;
    }
    return { ok: false as const, errors };
  }
  const { supporting_material, ...intake } = result.data;
  return { ok: true as const, intake: intake as FormIntake, supportingMaterial: supporting_material };
}
