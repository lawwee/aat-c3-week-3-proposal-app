import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Needed for forbidden() in lib/auth.ts.
  experimental: { authInterrupts: true },
  // Fonts read from disk by lib/proposal-pdf.tsx.
  outputFileTracingIncludes: {
    "/p/*/pdf": ["./node_modules/@fontsource/noto-sans/files/noto-sans-{latin,latin-ext,vietnamese,greek,cyrillic}-{400,700}-normal.woff"],
  },
  // Client links are private: keep them out of search engines and referrers.
  headers: async () => [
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
