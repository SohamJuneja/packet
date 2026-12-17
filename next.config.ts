import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // This app is its own root (there are unrelated lockfiles in parent folders).
  turbopack: { root: __dirname },
  outputFileTracingRoot: __dirname,
  // lib/db.ts reads migrations at runtime; make sure they ship with the server build.
  outputFileTracingIncludes: { "/**": ["./migrations/*.sql"] },
};

export default nextConfig;
