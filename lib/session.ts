import { SignJWT, jwtVerify } from "jose";

export type Role = "salesperson" | "approver";

export const SESSION_COOKIE = "session";
export const SESSION_SECONDS = 8 * 60 * 60;

export function isRole(value: unknown): value is Role {
  return value === "salesperson" || value === "approver";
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

export function signSession(role: Role, key: Uint8Array) {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(key);
}

export async function verifySession(token: string | undefined): Promise<{ role: Role } | null> {
  const config = getAuthConfig();
  if (!config || !token) return null;
  try {
    const { payload } = await jwtVerify(token, config.key, {
      algorithms: ["HS256"],
      requiredClaims: ["exp"],
    });
    return isRole(payload.role) ? { role: payload.role } : null;
  } catch {
    return null;
  }
}
