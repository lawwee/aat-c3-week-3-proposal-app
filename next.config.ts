import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Needed for forbidden() in lib/auth.ts.
  experimental: { authInterrupts: true },
};

export default nextConfig;
