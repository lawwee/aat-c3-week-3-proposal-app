export function formatDate(date: Date) {
  return date.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });
}

export function formatDateTime(date: Date) {
  return `${date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}

export function formatStatus(status: string) {
  const text = status.replaceAll("_", " ");
  return text[0].toUpperCase() + text.slice(1);
}

// A short code that tells apart proposals for the same company. Also used in the
// name of the PDF.
export const formatReference = (proposalId: string) => proposalId.slice(0, 6).toUpperCase();

// Who did something. Older events and the system have no name.
export function formatActor(role: string, name: string | null) {
  return name ? `${name} (${formatStatus(role)})` : formatStatus(role);
}
