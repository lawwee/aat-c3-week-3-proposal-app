import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Koya Talent Proposals" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: "2rem 2rem 5rem" }}>{children}</body>
    </html>
  );
}
