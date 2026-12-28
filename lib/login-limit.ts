import { eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { getDb } from "@/db";
import { loginAttempts } from "@/db/schema";

const MAX_TRIES = 5;
const lockTime = sql`interval '5 minutes'`;

async function clientIp() {
  // Vercel sets this header itself, so visitors cannot fake it there.
  return (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

// Counts the try before the password is checked, in one statement, so
// parallel requests cannot get extra guesses. Tries made while locked do not
// extend the lock.
export async function startAttempt() {
  const ip = await clientIp();
  const { failures, lastAttempt } = loginAttempts;
  const expired = sql`${lastAttempt} <= now() - ${lockTime}`;

  const [row] = await getDb()
    .insert(loginAttempts)
    .values({ ip, failures: 1 })
    .onConflictDoUpdate({
      target: loginAttempts.ip,
      set: {
        failures: sql`case when ${expired} then 1 else least(${failures} + 1, ${MAX_TRIES + 1}::int) end`,
        lastAttempt: sql`case when ${failures} >= ${MAX_TRIES}::int and not (${expired}) then ${lastAttempt} else now() end`,
      },
    })
    .returning({
      failures,
      secondsLeft: sql<number>`ceil(extract(epoch from ${lastAttempt} + ${lockTime} - now()))::int`,
    });

  return {
    locked: row.failures > MAX_TRIES,
    triesLeft: Math.max(MAX_TRIES - row.failures, 0),
    minutesLeft: Math.max(Math.ceil(row.secondsLeft / 60), 1),
  };
}

// A successful sign-in takes back its own try but keeps earlier failures.
// Otherwise someone with one role's password could reset the count and keep
// guessing the other role's.
export async function undoAttempt() {
  await getDb()
    .update(loginAttempts)
    .set({ failures: sql`greatest(${loginAttempts.failures} - 1, 0)` })
    .where(eq(loginAttempts.ip, await clientIp()));
}
