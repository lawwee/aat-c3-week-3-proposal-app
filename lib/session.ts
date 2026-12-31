import { SignJWT, jwtVerify } from "jose";
import { NAME_MAX } from "./limits";

export type Role = "salesperson" | "approver";
// The name is what the person typed at sign-in. Nothing proves it is theirs.
export type Session = { name: string; role: Role };

export const SESSION_COOKIE = "session";
export const SESSION_SECONDS = 8 * 60 * 60;

export function isRole(value: unknown): value is Role {
  return value === "salesperson" || value === "approver";
}

// Letters of any language, numbers, spaces and . , ' ’ -, starting with a letter.
const NAME = new RegExp(`^\\p{L}[\\p{L}\\p{M}\\p{N} .,'’-]{0,${NAME_MAX - 1}}$`, "u");

// The tidied name, or null if it cannot be used.
export function cleanName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC").replace(/\p{Zs}+/gu, " ").trim();
  return NAME.test(name) ? name : null;
}

// Returns null if any variable is missing, so callers deny access.
export function getAuthConfig() {
  const { SALES_PASSWORD, APPROVER_PASSWORD, SESSION_SECRET } = process.env;
  if (!SALES_PASSWORD || !APPROVER_PASSWORD || !SESSION_SECRET) {
    const missing = Object.entries({ SALES_PASSWORD, APPROVER_PASSWORD, SESSION_SECRET })
      .filter(([, value]) => !value)
      .map(([name]) => name);
    console.error(`Login disabled. Missing: ${missing.join(", ")}`);
    return null;
  }
  return {
    passwords: { salesperson: SALES_PASSWORD, approver: APPROVER_PASSWORD } satisfies Record<Role, string>,
    key: new TextEncoder().encode(SESSION_SECRET),
  };
}

export function signSession({ name, role }: Session, key: Uint8Array) {
  return new SignJWT({ name, role })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(key);
}

export async function verifySession(token: string | undefined): Promise<Session | null> {
  const config = getAuthConfig();
  if (!config || !token) return null;
  try {
    const { payload } = await jwtVerify(token, config.key, {
      algorithms: ["HS256"],
      requiredClaims: ["exp"],
    });
    const name = cleanName(payload.name);
    return name && isRole(payload.role) ? { name, role: payload.role } : null;
  } catch {
    return null;
  }
}
