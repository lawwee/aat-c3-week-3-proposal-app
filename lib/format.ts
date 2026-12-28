export function formatDate(date: Date) {
  return date.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });
}

export function formatStatus(status: string) {
  const text = status.replaceAll("_", " ");
  return text[0].toUpperCase() + text.slice(1);
}
