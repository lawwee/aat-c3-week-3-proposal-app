import { ImapFlow, type MessageStructureObject } from "imapflow";
import { errorReason } from "./errors";

// Gmail's own failure notices are the only proof accepted that an email bounced.
// They come from this address, and Gmail records that it checked the sender.
const NOTICE_FROM = "mailer-daemon@googlemail.com";
const MAX_NOTICES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export type BounceResult =
  | { outcome: "bounced"; reason: string }
  | { outcome: "none" }
  // `message` is for people, `reason` is the technical detail for the log.
  | { outcome: "unavailable"; message: string; reason: string };

type Sent = { messageId: string; recipient: string; sentAt: Date };

// Looks in the sending inbox for a notice that this exact email could not be
// delivered. Opens the mailbox read-only, so nothing in it changes.
export async function findBounce(sent: Sent, { user, pass }: { user: string; pass: string }): Promise<BounceResult> {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  // Connection problems also arrive as events. The awaited call reports them.
  client.on("error", () => {});
  try {
    await client.connect();
    // All Mail also has notices that someone archived. Its name depends on the language.
    const all = (await client.list()).find(({ specialUse }) => specialUse === "\\All");
    await client.mailboxOpen(all?.path ?? "INBOX", { readOnly: true });

    // Searching goes by whole days, so start a day early for time zones.
    const since = new Date(sent.sentAt.getTime() - DAY_MS);
    const found = (await client.search({ from: NOTICE_FROM, since }, { uid: true })) || [];
    if (found.length === 0) return { outcome: "none" };
    const notices = await client.fetchAll(
      found.slice(-MAX_NOTICES),
      { bodyStructure: true, headers: ["from", "authentication-results"] },
      { uid: true },
    );
    for (const { uid, headers, bodyStructure } of notices) {
      const part = findPart(bodyStructure, "message/delivery-status");
      if (!part || !isFromGmail(headers?.toString() ?? "")) continue;
      const { content } = await client.download(uid, part, { uid: true });
      const reason = content && bounceReason(await readText(content), sent);
      if (reason) return { outcome: "bounced", reason };
    }
    return { outcome: "none" };
  } catch (error) {
    const rejected = (error as { authenticationFailed?: boolean }).authenticationFailed;
    return {
      outcome: "unavailable",
      message: rejected
        ? "Gmail rejected the login. Check GMAIL_USER and GMAIL_APP_PASSWORD."
        : "Could not read the Gmail inbox. Please try again.",
      reason: errorReason(error),
    };
  } finally {
    client.close();
  }
}

function findPart(node: MessageStructureObject | undefined, type: string): string | undefined {
  if (!node) return undefined;
  if (node.type.toLowerCase() === type) return node.part ?? "1";
  // An attached email can hold a notice of its own, which is not this one.
  for (const child of node.childNodes ?? []) {
    const part = node.type.toLowerCase() === "message/rfc822" ? undefined : findPart(child, type);
    if (part) return part;
  }
  return undefined;
}

async function readText(stream: AsyncIterable<Buffer | string>) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

// "Name: value" lines, with wrapped lines joined and names in lower case.
function parseFields(text: string) {
  return text
    .replace(/\r?\n[ \t]+/g, " ")
    .split(/\r?\n/)
    .flatMap((line) => {
      const colon = line.indexOf(":");
      return colon > 0 ? [{ name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() }] : [];
    });
}

// Anyone can write "mailer-daemon" as the sender. Gmail adds its own check of
// that above any other, so only the first result is trusted.
export function isFromGmail(headers: string) {
  const fields = parseFields(headers);
  const from = fields.filter(({ name }) => name === "from");
  const address = from[0]?.value.match(/<([^<>]*)>\s*$/)?.[1] ?? from[0]?.value;
  const checked = fields.find(({ name }) => name === "authentication-results")?.value.toLowerCase() ?? "";
  return (
    from.length === 1 &&
    address.trim().toLowerCase() === NOTICE_FROM &&
    /^mx\.google\.com\s*;/.test(checked) &&
    /;\s*dmarc=pass\b[^;]*\bheader\.from=googlemail\.com(?![\w.-])/.test(checked)
  );
}

// Why delivery failed, or null if the notice is about another email or address,
// or only says that delivery is delayed.
export function bounceReason(report: string, { messageId, recipient }: Pick<Sent, "messageId" | "recipient">) {
  // The first block is about the email. Each block after it is about one recipient.
  const [email, ...recipients] = report.trim().split(/(?:\r?\n[ \t]*){2,}/).map((block) => {
    const fields = parseFields(block);
    return (name: string) => fields.find((field) => field.name === name)?.value ?? "";
  });
  if (!email || email("x-original-message-id") !== messageId) return null;
  const failed = recipients.find(
    (field) =>
      field("action").toLowerCase() === "failed" &&
      field("final-recipient").replace(/^rfc822;\s*/i, "").toLowerCase() === recipient.toLowerCase(),
  );
  if (!failed) return null;
  return (failed("diagnostic-code").replace(/^smtp;\s*/i, "") || `Status ${failed("status") || "unknown"}`).slice(0, 1000);
}
