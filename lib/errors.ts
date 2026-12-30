// The reason to store in events.error. Drizzle's own message repeats the whole
// query and its values, so the database's message underneath is used instead.
export function errorReason(error: unknown) {
  const source = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return (source instanceof Error ? source.message : String(source)).slice(0, 1000);
}
