import { cookies } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession, type Role } from "./session";

// For display only. Use requireUser or requireRole to protect something.
export async function getSession() {
  return verifySession((await cookies()).get(SESSION_COOKIE)?.value);
}

// Every protected page, route and server action must call requireUser or
// requireRole, outside any try/catch (both work by throwing).
export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export async function requireRole(role: Role) {
  const session = await requireUser();
  if (session.role !== role) forbidden();
  return session;
}
