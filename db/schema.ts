import { integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Intake } from "../lib/intake-fields";
import type { ApprovedSnapshot, EventDetails, SectionInputs } from "../lib/proposal";

export const status = pgEnum("proposal_status", [
  "draft", "pending_approval", "changes_requested", "approved", "sending", "send_failed", "sent",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const proposals = pgTable("proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: status("status").notNull().default("draft"),
  intake: jsonb("intake").$type<Intake>().notNull(),
  supportingMaterial: text("supporting_material"),
  approvedSnapshot: jsonb("approved_snapshot").$type<ApprovedSnapshot>(),
  shareToken: uuid("share_token").notNull().defaultRandom().unique(),
  // Set while Claude is writing, so a second request cannot start.
  generationStartedAt: timestamp("generation_started_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// Append-only: the newest row per (proposal, key) is the current text.
export const sectionVersions = pgTable("section_versions", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id),
  key: text("key").notNull(),
  content: text("content").notNull(),
  // The intake details it was written from. Null for text older than this column.
  inputs: jsonb("inputs").$type<SectionInputs>(),
  createdAt: createdAt(),
});

export const events = pgTable("events", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  proposalId: uuid("proposal_id").references(() => proposals.id),
  // The role, or "system".
  actor: text("actor").notNull(),
  // The name typed at sign-in. Null for the system and for older events.
  actorName: text("actor_name"),
  type: text("type").notNull(),
  error: text("error"),
  comment: text("comment"),
  details: jsonb("details").$type<EventDetails>(),
  createdAt: createdAt(),
});

// One row per IP address, used by lib/login-limit.ts.
export const loginAttempts = pgTable("login_attempts", {
  ip: text("ip").primaryKey(),
  failures: integer("failures").notNull(),
  lastAttempt: timestamp("last_attempt", { withTimezone: true }).notNull().defaultNow(),
});
