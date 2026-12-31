import type { ReactNode } from "react";
import { getSession } from "@/lib/auth";
import { formatStatus } from "@/lib/format";
import { logout } from "./login/actions";

// What staff see around every page. Not used by the client page in app/p.
export async function AppShell({ children }: { children: ReactNode }) {
  const session = await getSession();
  return (
    <>
      {session && (
        <header className="session">
          <span>{session.name} | {formatStatus(session.role)}</span>
          <form action={logout}>
            <button type="submit">Log out</button>
          </form>
        </header>
      )}
      {children}
      <a
        href="/api/health"
        target="_blank"
        rel="noreferrer"
        style={{ position: "fixed", background: "white", right: "1rem", bottom: "1rem", padding: "0.4rem 0.8rem", border: "1px solid #888", borderRadius: "0.3rem", color: "inherit", textDecoration: "none" }}
      >
        System health
      </a>
    </>
  );
}
