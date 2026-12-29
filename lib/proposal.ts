import { createHash } from "node:crypto";
import { formatDate } from "./format";
import type { Intake } from "./intake-fields";
import { sectionKeySchema, type SectionKey, type Sections } from "./prompt";

export type ProposalDocument = {
  title: string;
  preparedBy: string;
  date: string;
  // `key` marks the sections Claude wrote, which can be edited and revised.
  sections: { key?: SectionKey; heading: string; level: 2 | 3; text: string }[];
};

// Wording follows assets/proposal-template.md. Claude wrote `sections`;
// everything else is fixed text or copied from the intake.
export function assembleProposal(intake: Intake, sections: Sections): ProposalDocument {
  const timeline = intake.proposed_timeline ?? "[NEEDS INPUT: proposed timeline]";
  const pricing = intake.estimated_pricing ?? "[NEEDS INPUT: estimated pricing]";

  return {
    title: `Proposal for ${intake.client_name}`,
    preparedBy: intake.salesperson_name,
    date: formatDate(new Date(intake.date_of_call)),
    sections: [
      { key: "introduction", level: 2, heading: "1. Introduction", text: sections.introduction },
      {
        level: 2,
        heading: "2. Proposed Solution",
        text: `Here is a high-level overview of what we are proposing for ${intake.client_name}.`,
      },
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
        level: 2,
        heading: "4. Timeline",
        text: `We estimate this project can be completed within:\n\n${timeline}\n\nThis includes implementation, testing, and feedback iteration.`,
      },
      {
        level: 2,
        heading: "5. Pricing",
        text: `The estimated cost for this engagement is:\n\n${pricing}\n\nIf your needs change during the project, we will work with you to adjust the scope and pricing.`,
      },
      {
        level: 2,
        heading: "6. Next Steps",
        text: `If you are happy with this proposal, we will send over an agreement to formalize the engagement and start the project. You can reach us with any questions.\n\nLooking forward to working together.\n\nWarm regards,\n\n${intake.salesperson_name}\nKoya Talent`,
      },
    ],
  };
}

export const GAP_PATTERN = /(\[NEEDS INPUT:[^\]]*\])/;

export function findGaps(document: ProposalDocument) {
  return document.sections.flatMap((section) => section.text.match(new RegExp(GAP_PATTERN, "g")) ?? []);
}

export const SECTION_LABELS: Record<SectionKey, string> = {
  introduction: "Introduction",
  project_scope: "Project Scope",
  recommended_approach: "Recommended Approach",
  deliverables: "Deliverables",
};

// Fingerprint of the intake details a section depends on. Details that code
// copies into the document, such as pricing, are left out: they never make
// Claude's text out of date.
export function sectionHash(key: SectionKey, intake: Intake, supportingMaterial: string | null) {
  const inputs = [
    intake.company_name,
    intake.client_needs_summary,
    intake.project_scope,
    supportingMaterial,
    (key === "introduction" ? intake.goals_and_objectives : intake.recommended_services) ?? null,
  ];
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
}

export type CurrentSections = Record<SectionKey, { id: number; content: string; inputHash: string | null }>;

export function outdatedSections(current: CurrentSections, intake: Intake, supportingMaterial: string | null) {
  return sectionKeySchema.options.filter((key) => current[key].inputHash !== sectionHash(key, intake, supportingMaterial));
}
