import type { NextConfig } from "next";

const csp = "base-uri 'self'; form-action 'self'; object-src 'none'";
const common = [
  { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }, { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  output: process.env.BUILD_STANDALONE ? "standalone" : undefined,
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
  outputFileTracingIncludes: { "/api/wordpress-plugin": ["./integrations/wordpress/*"] },
  headers: async () => [
    { source: "/(.*)", headers: common },
    // Public forms are the only pages other websites may show in a frame. They never depend on being signed in.
    { source: "/((?!f/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: `frame-ancestors 'none'; ${csp}` }] },
    { source: "/f/:path*", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors *; ${csp}` }] },
  ],
};

export default nextConfig;
