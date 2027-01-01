import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Needed for forbidden() in lib/auth.ts.
  experimental: { authInterrupts: true },
  // Fonts read from disk by lib/proposal-pdf.tsx.
  outputFileTracingIncludes: {
    "/p/*/pdf": ["./node_modules/@fontsource/noto-sans/files/noto-sans-{latin,latin-ext,vietnamese,greek,cyrillic}-{400,700}-normal.woff"],
  },
  headers: async () => [
    // No other website may show the app inside a frame.
    {
      source: "/:path*",
      headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }],
    },
    // Client links are private: keep them out of search engines and referrers.
    {
      source: "/p/:path*",
      headers: [
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],
};

export default nextConfig;
