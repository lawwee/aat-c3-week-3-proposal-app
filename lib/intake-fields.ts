// The one list of intake fields. Keys match assets/intake-form-fields.md.
// The form, details page and validation all read from here.
type Field = {
  key: string;
  label: string;
  type: "text" | "email" | "date" | "textarea";
  required: boolean;
  max: number;
};

export const FIELDS = [
  { key: "client_name", label: "Client name", type: "text", required: true, max: 200 },
  { key: "client_email", label: "Client email", type: "email", required: true, max: 254 },
  { key: "company_name", label: "Company name", type: "text", required: true, max: 200 },
  { key: "date_of_call", label: "Date of call", type: "date", required: true, max: 10 },
  { key: "salesperson_name", label: "Salesperson name", type: "text", required: true, max: 200 },
  { key: "client_needs_summary", label: "Summary of client's needs", type: "textarea", required: true, max: 5000 },
  { key: "project_scope", label: "Project scope", type: "textarea", required: true, max: 5000 },
  { key: "goals_and_objectives", label: "Goals and objectives", type: "textarea", required: false, max: 5000 },
  { key: "recommended_services", label: "Recommended services or deliverables", type: "textarea", required: false, max: 5000 },
  { key: "proposed_timeline", label: "Proposed timeline", type: "textarea", required: false, max: 1000 },
  { key: "estimated_pricing", label: "Estimated pricing", type: "textarea", required: false, max: 1000 },
] as const satisfies readonly Field[];

export const SUPPORTING_MAX = 20_000;

type FieldDef = (typeof FIELDS)[number];
type RequiredKey = Extract<FieldDef, { required: true }>["key"];
type OptionalKey = Extract<FieldDef, { required: false }>["key"];

// Standard wording the salesperson has replaced. It is edited on the proposal,
// not in the form. `proposed_solution_company` is the company name when that
// text was saved, because the text usually mentions it.
export const WORDING_KEYS = ["proposed_solution", "proposed_solution_company", "next_steps"] as const;
type Wording = Partial<Record<(typeof WORDING_KEYS)[number], string>>;

export type Intake = Record<RequiredKey, string> & Partial<Record<OptionalKey, string>> & Wording;
// The salesperson's name comes from their sign-in, never from the form.
export const FORM_FIELDS = FIELDS.filter((field) => field.key !== "salesperson_name");
export type FormIntake = Omit<Intake, "salesperson_name">;

export type FormKey = keyof FormIntake | "supporting_material";

export function missingFields(intake: Intake) {
  return FIELDS.filter((field) => !intake[field.key]);
}
