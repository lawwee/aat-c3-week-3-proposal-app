import type { ReactNode } from "react";
import { getSession } from "@/lib/auth";
import "./globals.css";
import { logout } from "./login/actions";

export const metadata = { title: "Koya Talent Proposals" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: "2rem 2rem 5rem" }}>
        {session && (
          <header className="session">
            <span>Signed in as {session.role}</span>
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
      </body>
    </html>
  );
}
