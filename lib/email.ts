import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { errorReason } from "./errors";
import type { ApprovedSnapshot } from "./proposal";
import { clientPath } from "./share";

// One attempt must finish well before SEND_CHECK_SECONDS in lib/delivery.ts.
const SEND_LIMIT_MS = 45_000;

type Settings = { user: string; pass: string; appUrl: URL };

// The settings for sending, or the names of those that are missing or invalid.
export function emailSettings(): Settings | { missing: string[] } {
  const user = process.env.GMAIL_USER?.trim() ?? "";
  // Google shows app passwords in groups of four with spaces.
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "") ?? "";
  const appUrl = URL.parse(process.env.APP_URL?.trim() ?? "");
  const missing = [
    !user.includes("@") && "GMAIL_USER",
    !pass && "GMAIL_APP_PASSWORD",
    !(appUrl && /^https?:$/.test(appUrl.protocol)) && "APP_URL",
  ].filter((name) => name !== false);
  return missing.length > 0 || !appUrl ? { missing } : { user, pass, appUrl };
}

export type ClientEmail = { to: string; name: string; subject: string; text: string; link: string };

// Wording follows assets/client-email-template.md. Everything comes from the
// approved snapshot. `companyName` is for approvals that did not store it.
export function clientEmail(snapshot: ApprovedSnapshot, companyName: string, token: string, appUrl: URL): ClientEmail {
  const link = new URL(clientPath(token), appUrl).href;
  return {
    to: snapshot.clientEmail,
    name: snapshot.clientName,
    subject: `Proposal for ${snapshot.companyName ?? companyName}`,
    link,
    text: `Hi ${snapshot.clientName},

Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.

You can view the proposal here: ${link}

This document outlines the project scope, timeline, pricing details, and recommended approach.

If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.

Looking forward to hearing your thoughts.

Best regards,

${snapshot.document.preparedBy}

Koya Talent
`,
  };
}

export type SendResult =
  | { outcome: "sent"; messageId: string }
  // `message` is for people, `reason` is the technical detail for the log.
  | { outcome: "failed" | "unknown"; message: string; reason: string };

// Made before sending, so it is known even if the result is not. A failure
// notice names the email by this id.
export const newMessageId = ({ user }: Settings) => `<${randomUUID()}@${user.split("@").at(-1)}>`;

// Tries once and never retries.
export async function sendClientEmail(email: ClientEmail, messageId: string, { user, pass }: Settings): Promise<SendResult> {
  try {
    const transport = nodemailer.createTransport({
      service: "gmail",
      auth: { user, pass },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    const info = await transport.sendMail({
      from: { name: "Koya Talent", address: user },
      to: { name: email.name, address: email.to },
      subject: email.subject,
      text: email.text,
      messageId,
      signal: AbortSignal.timeout(SEND_LIMIT_MS),
    });
    return { outcome: "sent", messageId: info.messageId };
  } catch (error) {
    return { ...explain(error as SmtpError), reason: errorReason(error) };
  }
}

type SmtpError = { code?: string; originalCode?: string; responseCode?: number };

// These can only happen before the message is handed over.
const NEVER_SENT = ["EAUTH", "ENOAUTH", "EENVELOPE", "EDNS", "ETLS", "ECONFIG"];

// "failed" only when the email was certainly not accepted. Nodemailer reports a
// timeout or dropped connection the same way before and after the message is
// handed over, so those are "unknown".
function explain({ code = "", originalCode, responseCode = 0 }: SmtpError): { outcome: "failed" | "unknown"; message: string } {
  const failed = (message: string) => ({ outcome: "failed" as const, message });
  if (code === "EAUTH" || code === "ENOAUTH") return failed("Gmail rejected the login. Check GMAIL_USER and GMAIL_APP_PASSWORD.");
  if (code === "EENVELOPE") return failed("Gmail refused the client's email address or the sender. Check the address.");
  if (responseCode >= 400) return failed("Gmail refused the message.");
  if (NEVER_SENT.includes(code) || originalCode === "ECONNREFUSED") return failed("Could not connect to Gmail.");
  return { outcome: "unknown", message: "The connection to Gmail was lost, so we do not know whether the email was sent." };
}
