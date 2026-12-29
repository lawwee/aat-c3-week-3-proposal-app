import { integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Intake } from "../lib/intake-fields";

export const status = pgEnum("proposal_status", [
  "draft", "pending_approval", "changes_requested", "approved", "send_failed", "sent",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const proposals = pgTable("proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: status("status").notNull().default("draft"),
  intake: jsonb("intake").$type<Intake>().notNull(),
  supportingMaterial: text("supporting_material"),
  approvedSnapshot: jsonb("approved_snapshot"),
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
  // Fingerprint of the intake it was written from. See sectionHash in lib/proposal.ts.
  inputHash: text("input_hash"),
  createdAt: createdAt(),
});

export const events = pgTable("events", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  proposalId: uuid("proposal_id").references(() => proposals.id),
  actor: text("actor").notNull(),
  type: text("type").notNull(),
  error: text("error"),
  createdAt: createdAt(),
});

// One row per IP address, used by lib/login-limit.ts.
export const loginAttempts = pgTable("login_attempts", {
  ip: text("ip").primaryKey(),
  failures: integer("failures").notNull(),
  lastAttempt: timestamp("last_attempt", { withTimezone: true }).notNull().defaultNow(),
});
