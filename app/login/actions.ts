"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { NAME_MAX } from "@/lib/limits";
import { startAttempt, undoAttempt } from "@/lib/login-limit";
import { SESSION_COOKIE, SESSION_SECONDS, cleanName, getAuthConfig, isRole, signSession, type Role } from "@/lib/session";

export type LoginState = { id: string; error: string; name: string; role: Role } | null;

function matches(a: string, b: string) {
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}

// Public by design: this is how a user signs in.
export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const role = formData.get("role");
  const password = formData.get("password");
  const typedName = formData.get("name");
  // A new id each time makes the form show the message afresh.
  const fail = (error: string): LoginState => ({
    id: crypto.randomUUID(),
    error,
    name: typeof typedName === "string" ? typedName.slice(0, NAME_MAX) : "",
    role: isRole(role) ? role : "salesperson",
  });

  const config = getAuthConfig();
  if (!config) return fail("Incorrect role or password.");

  // Checked before the password, so a mistyped name does not use up a try.
  const name = cleanName(typedName);
  if (!name) return fail(`Enter your name in up to ${NAME_MAX} characters: letters, numbers, spaces and . , ' -`);

  try {
    const attempt = await startAttempt();
    const lockedMessage = `Too many failed tries. Try again in ${attempt.minutesLeft} minute${attempt.minutesLeft === 1 ? "" : "s"}.`;
    if (attempt.locked) return fail(lockedMessage);

    if (!isRole(role) || typeof password !== "string" || !matches(password, config.passwords[role])) {
      if (attempt.triesLeft === 0) return fail(lockedMessage);
      return fail(`Incorrect role or password. ${attempt.triesLeft} ${attempt.triesLeft === 1 ? "try" : "tries"} left.`);
    }
    await undoAttempt();
  } catch (error) {
    // Without the count there is no limit on guesses, so refuse to sign in.
    console.error("Login attempt check failed", error);
    return fail("Sign-in is unavailable right now. Please try again shortly.");
  }

  (await cookies()).set(SESSION_COOKIE, await signSession({ name, role }, config.key), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  redirect("/");
}

export async function logout() {
  await requireUser();
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
