import { createHash } from "node:crypto";
import { z } from "zod";
import { formatDate } from "./format";
import { FIELDS, FORM_FIELDS, type Intake } from "./intake-fields";
import { sectionKeySchema, type SectionKey, type Sections } from "./prompt";

export type ProposalDocument = {
  title: string;
  preparedBy: string;
  date: string;
  // `key` is missing in approvals from before every section could be edited.
  sections: { key?: SectionKey | DetailKey; heading: string; level: 2 | 3; text: string }[];
};

// The sections Claude does not write. Timeline and pricing are intake fields;
// the other two are standard wording that can be replaced.
export const detailKeySchema = z.enum(["proposed_solution", "proposed_timeline", "estimated_pricing", "next_steps"]);
export type DetailKey = z.infer<typeof detailKeySchema>;

// Undefined for the sections that have no standard wording.
export function standardText(intake: Intake, key: DetailKey) {
  if (key === "proposed_solution") return `Here is a high-level overview of what we are proposing for ${intake.company_name}.`;
  if (key === "next_steps") {
    return "If you are happy with this proposal, we will send over an agreement to formalize the engagement and start the project. You can reach us with any questions.\n\nLooking forward to working together.";
  }
}

// The part of the section that can be edited. Empty if it is missing.
export const detailText = (intake: Intake, key: DetailKey) => intake[key] ?? standardText(intake, key) ?? "";

// Wording follows assets/proposal-template.md. Claude wrote `sections`;
// everything else is standard wording or copied from the intake.
export function assembleProposal(intake: Intake, sections: Sections): ProposalDocument {
  const timeline = detailText(intake, "proposed_timeline") || "[NEEDS INPUT: proposed timeline]";
  const pricing = detailText(intake, "estimated_pricing") || "[NEEDS INPUT: estimated pricing]";

  return {
    title: `Proposal for ${intake.company_name}`,
    preparedBy: intake.salesperson_name,
    date: formatDate(new Date(intake.date_of_call)),
    sections: [
      { key: "introduction", level: 2, heading: "1. Introduction", text: sections.introduction },
      { key: "proposed_solution", level: 2, heading: "2. Proposed Solution", text: detailText(intake, "proposed_solution") },
      { key: "project_scope", level: 3, heading: "Project Scope", text: sections.project_scope },
      {
        key: "recommended_approach",
        level: 3,
        heading: "Recommended Approach",
        text: `${sections.recommended_approach}\n\nThis approach has been designed to create impact while staying practical for your current systems, team capacity, and goals.`,
      },
      {
        key: "deliverables",
        level: 2,
        heading: "3. Deliverables",
        text: `You can expect the following key deliverables:\n\n${sections.deliverables}`,
      },
      {
        key: "proposed_timeline",
        level: 2,
        heading: "4. Timeline",
        text: `We estimate this project can be completed within:\n\n${timeline}\n\nThis includes implementation, testing, and feedback iteration.`,
      },
      {
        key: "estimated_pricing",
        level: 2,
        heading: "5. Pricing",
        text: `The estimated cost for this engagement is:\n\n${pricing}\n\nIf your needs change during the project, we will work with you to adjust the scope and pricing.`,
      },
      {
        key: "next_steps",
        level: 2,
        heading: "6. Next Steps",
        text: `${detailText(intake, "next_steps")}\n\nWarm regards,\n\n${intake.salesperson_name}\nKoya Talent`,
      },
    ],
  };
}

// Splits text into the two formats Claude is asked for: paragraphs and "- "
// bullets. Used by the page and the PDF.
export function splitBlocks(text: string) {
  const bullet = /^\s*[-*•]\s+/;
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const list = bullet.test(line);
    const last = blocks.at(-1);
    if (!line.trim()) blocks.push({ list: false, lines: [] });
    else if (last?.lines.length && last.list === list) last.lines.push(line.replace(bullet, ""));
    else blocks.push({ list, lines: [line.replace(bullet, "")] });
  }
  return blocks.filter((block) => block.lines.length > 0);
}

// Also matches markers mistyped by hand, such as "[needs input goals".
export const GAP_PATTERN = /(\[\s*NEEDS\s+INPUT[^\]\n]*\]?)/i;

// The client's name is only in the email, so it is checked separately.
export function findGaps(document: ProposalDocument, clientName: string) {
  const texts = [clientName, document.title, document.preparedBy, ...document.sections.map((section) => section.text)];
  return texts.flatMap((text) => text.match(new RegExp(GAP_PATTERN, "gi")) ?? []);
}

export const SECTION_LABELS: Record<SectionKey | DetailKey, string> = {
  introduction: "Introduction",
  project_scope: "Project Scope",
  recommended_approach: "Recommended Approach",
  deliverables: "Deliverables",
  proposed_solution: "Proposed Solution",
  proposed_timeline: "Timeline",
  estimated_pricing: "Pricing",
  next_steps: "Next Steps",
};

// What the approver signed off. Only this is ever sent to the client.
export type ApprovedSnapshot = {
  document: ProposalDocument;
  clientName: string;
  clientEmail: string;
  // Missing in approvals from before this was added.
  companyName?: string;
};

const ALL_SECTIONS = sectionKeySchema.options;

// Identifies what the salesperson agreed to send.
export const snapshotFingerprint = (snapshot: ApprovedSnapshot) =>
  createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");

// The intake details Claude writes from. A change to one makes the sections in
// `outdates` outdated. Those in `check` could mention it too, so people are told
// to read them, but they do not block submission. Price, timeline, names, email
// and date are not here because code adds them to the document.
const INPUT_FIELDS = {
  company_name: { outdates: ALL_SECTIONS, check: [] },
  client_needs_summary: { outdates: ["introduction"], check: [] },
  goals_and_objectives: { outdates: ["introduction"], check: [] },
  recommended_services: { outdates: ["deliverables"], check: ["project_scope", "recommended_approach"] },
  project_scope: { outdates: ["project_scope"], check: ["recommended_approach", "deliverables"] },
  supporting_material: { outdates: ALL_SECTIONS, check: [] },
} satisfies Record<string, { outdates: SectionKey[]; check: SectionKey[] }>;
type InputField = keyof typeof INPUT_FIELDS;
type Effect = "outdates" | "check";
export type SectionInputs = Record<InputField, string | null>;

export function sectionInputs(intake: Intake, supportingMaterial: string | null): SectionInputs {
  return {
    company_name: intake.company_name,
    client_needs_summary: intake.client_needs_summary,
    goals_and_objectives: intake.goals_and_objectives ?? null,
    recommended_services: intake.recommended_services ?? null,
    project_scope: intake.project_scope,
    supporting_material: supportingMaterial,
  };
}

// Labels of the fields that differ and matter to this section.
export function changedFields(section: SectionKey, before: SectionInputs, now: SectionInputs, effects: Effect[] = ["outdates"]) {
  return (Object.keys(INPUT_FIELDS) as InputField[])
    .filter((field) => before[field] !== now[field] && effects.some((effect) => (INPUT_FIELDS[field][effect] as SectionKey[]).includes(section)))
    .map((field) => FIELDS.find(({ key }) => key === field)?.label ?? "Supporting material");
}

// Extra facts stored with an event. A confirmation keeps the exact section
// version and the intake details it was confirmed against.
export type EventDetails = { sections?: (SectionKey | DetailKey)[]; versionId?: number; inputs?: SectionInputs; recipient?: string; messageId?: string };

export type Confirmation = { inputs: SectionInputs; actor: string; actorName: string | null; createdAt: Date };
export type CurrentSections = Record<
  SectionKey,
  // Confirmations of this version, newest first.
  { id: number; content: string; inputs: SectionInputs | null; confirmations: Confirmation[] }
>;

export type SectionCheck = {
  key: SectionKey;
  // "confirmed": the intake changed, but a person said the text is still accurate.
  state: "current" | "confirmed" | "outdated";
  // What changed. Null if the section was written before this was tracked.
  changed: string[] | null;
  confirmation?: Confirmation;
  // Changed fields the text might also mention, until it is rewritten or
  // confirmed. Only a reminder to read it.
  worthChecking: string[];
};

export function checkSections(current: CurrentSections, inputs: SectionInputs): SectionCheck[] {
  return sectionKeySchema.options.map((key) => {
    const { inputs: written, confirmations } = current[key];
    // Every intake this version was written from or confirmed against, newest first.
    const known = [...confirmations.map((item) => item.inputs), ...(written ? [written] : [])];
    const matches = (item: SectionInputs, effects: Effect[]) => changedFields(key, item, inputs, effects).length === 0;
    const changedSince = (effect: Effect) =>
      known.some((item) => matches(item, [effect])) ? [] : known[0] && changedFields(key, known[0], inputs, [effect]);

    const outdatedBy = changedSince("outdates") ?? null;
    const worthChecking = changedSince("check") ?? [];
    if (outdatedBy?.length !== 0) return { key, state: "outdated", changed: outdatedBy, worthChecking };

    // Whatever changed since it was written and is no longer flagged was confirmed.
    const settled: Effect[] = worthChecking.length > 0 ? ["outdates"] : ["outdates", "check"];
    const changed = written && changedFields(key, written, inputs, settled);
    if (changed?.length === 0) return { key, state: "current", changed, worthChecking };
    const confirmation = confirmations.find((item) => matches(item.inputs, settled)) ?? confirmations[0];
    return { key, state: "confirmed", changed, confirmation, worthChecking };
  });
}

// Sections that a person can bring up to date, by updating or confirming them.
export const isFlagged = ({ state, worthChecking }: SectionCheck) => state === "outdated" || worthChecking.length > 0;

export const describeChange = (changed: string[] | null) =>
  changed ? `${changed.join(", ")} changed` : "written before changes were tracked";

export function currentTexts(current: CurrentSections): Sections {
  return {
    introduction: current.introduction.content,
    project_scope: current.project_scope.content,
    recommended_approach: current.recommended_approach.content,
    deliverables: current.deliverables.content,
  };
}

// Everything that must be fixed before the proposal can be submitted.
export function submissionProblems(intake: Intake, supportingMaterial: string | null, current: CurrentSections | null) {
  if (!current) return ["The proposal has not been generated, or a section is missing."];
  const gaps = findGaps(assembleProposal(intake, currentTexts(current)), intake.client_name);
  const outdated = checkSections(current, sectionInputs(intake, supportingMaterial)).filter(({ state }) => state === "outdated");
  const oldName = intake.proposed_solution && intake.proposed_solution_company !== intake.company_name;
  return [
    ...(oldName ? ["Proposed Solution was written before the company name changed. Open it with Edit text, check the name, then save it"] : []),
    ...[...new Set(gaps)].map((gap) => `Missing: ${gap}`),
    ...outdated.map(({ key, changed }) => `${SECTION_LABELS[key]} is out of date (${describeChange(changed)})`),
  ];
}

// Identifies the details a person saw when they opened the edit page. Wording
// edited on the proposal is left out, because saving the form keeps it.
export const formFingerprint = (intake: Intake, supportingMaterial: string | null) =>
  createHash("sha256")
    .update(JSON.stringify([FORM_FIELDS.map(({ key }) => intake[key] ?? null), supportingMaterial]))
    .digest("hex");

// Identifies exactly what a person is looking at, so an action from an old tab
// cannot apply to a version they have not seen.
export function proposalFingerprint(intake: Intake, supportingMaterial: string | null, current: CurrentSections) {
  const seen = [
    FIELDS.map(({ key }) => intake[key] ?? null),
    supportingMaterial,
    sectionKeySchema.options.map((key) => current[key].id),
    assembleProposal(intake, currentTexts(current)),
  ];
  return createHash("sha256").update(JSON.stringify(seen)).digest("hex");
}
