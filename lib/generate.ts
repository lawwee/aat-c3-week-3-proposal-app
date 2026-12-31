import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { Intake } from "./intake-fields";
import {
  GOALS_GAP,
  REVISION_PROMPT,
  SYSTEM_PROMPT,
  buildMessage,
  buildRevisionMessage,
  sectionsSchema,
  type PreviousIntake,
  type SectionKey,
  type Sections,
} from "./prompt";

// Two tries of 90 seconds fit inside the page's maxDuration of 200 seconds.
const TIMEOUT_MS = 90_000;
const MAX_RETRIES = 1;

// How long a generation can hold a proposal. Longer than maxDuration, so it
// only runs out if the server stopped partway.
export const GENERATION_CLAIM_MS = 4 * 60 * 1000;

// `message` is the technical reason, for the log. `userMessage` is shown.
export class GenerationError extends Error {
  constructor(readonly userMessage: string, reason: string) {
    super(reason);
    this.name = "GenerationError";
  }
}

const SETUP = "Proposal generation is not set up correctly. Please tell the person who runs this app.";
const BUSY = "Claude is busy or took too long. Nothing was saved; please try again in a moment.";
const DECLINED = "Claude declined to write this proposal. Check the intake and supporting material, then try again.";
const INCOMPLETE = "Claude returned an incomplete proposal. Nothing was saved; please try again.";

export async function generateSections(intake: Intake, supportingMaterial: string | null): Promise<Sections> {
  const sections = await callClaude(SYSTEM_PROMPT, buildMessage(intake, supportingMaterial), sectionsSchema);
  // The gap must show even if Claude forgot to mark it.
  if (!intake.goals_and_objectives && !sections.introduction.includes(GOALS_GAP)) {
    sections.introduction += `\n\n${GOALS_GAP}`;
  }
  return sections;
}

// Rewrites only the sections in `keys`. Without an instruction, it brings them
// in line with the current intake.
export async function reviseSections(
  intake: Intake,
  supportingMaterial: string | null,
  current: Sections,
  keys: SectionKey[],
  instruction: string | null,
  previous: PreviousIntake = null,
): Promise<Partial<Sections>> {
  const mask = Object.fromEntries(keys.map((key) => [key, true])) as Record<SectionKey, true>;
  const sections: Partial<Sections> = await callClaude(
    REVISION_PROMPT,
    buildRevisionMessage(intake, supportingMaterial, current, keys, instruction, previous),
    sectionsSchema.pick(mask),
  );
  // Claude may not remove the gap itself. A person can, by editing the text.
  const { introduction } = sections;
  if (
    introduction &&
    !intake.goals_and_objectives &&
    current.introduction.includes(GOALS_GAP) &&
    !introduction.includes(GOALS_GAP)
  ) {
    sections.introduction = `${introduction}\n\n${GOALS_GAP}`;
  }
  return sections;
}

async function callClaude<T>(system: string, content: string, schema: z.ZodType<T>): Promise<T> {
  const { CLAUDE_API_KEY: apiKey, CLAUDE_MODEL: model } = process.env;
  if (!apiKey || !model) {
    throw new GenerationError(SETUP, `Missing: ${[!apiKey && "CLAUDE_API_KEY", !model && "CLAUDE_MODEL"].filter(Boolean).join(", ")}`);
  }

  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: MAX_RETRIES });
  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model,
      max_tokens: 16_000, // Includes the model's thinking.
      system,
      messages: [{ role: "user", content }],
      output_config: { format: zodOutputFormat(schema) },
    });
  } catch (error) {
    throw toGenerationError(error);
  }

  // Check why it stopped before reading the text: a refusal or a cut-off reply
  // can still contain text.
  if (response.stop_reason === "refusal") {
    throw new GenerationError(DECLINED, `Claude refused (category: ${response.stop_details?.category ?? "none"})`);
  }
  if (response.stop_reason !== "end_turn") {
    throw new GenerationError(INCOMPLETE, `Claude stopped early: ${response.stop_reason}`);
  }

  const text = response.content.find((block) => block.type === "text")?.text ?? "";
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new GenerationError(INCOMPLETE, "Claude's reply was not valid JSON");
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new GenerationError(INCOMPLETE, `Claude's reply failed validation. ${issues.join("; ")}`);
  }
  return result.data;
}

function toGenerationError(error: unknown) {
  const reason = `Claude API error: ${error instanceof Error ? error.message : String(error)}`;
  // No response, rate limited, or a fault on Claude's side: worth retrying.
  const temporary =
    error instanceof Anthropic.APIConnectionError ||
    error instanceof Anthropic.RateLimitError ||
    error instanceof Anthropic.InternalServerError;
  return new GenerationError(temporary ? BUSY : SETUP, reason);
}
