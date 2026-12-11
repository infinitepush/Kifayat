import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    // Only proxy /api/* if BACKEND_URL or NEXT_PUBLIC_BACKEND_URL is explicitly configured.
    // On full-stack Vercel deployments without BACKEND_URL, Next.js serves its own /api/* routes.
    const backendUrl =
      process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL;

    if (!backendUrl) return [];

    // Use beforeFiles so an explicit backend proxy takes priority over local API routes
    return {
      beforeFiles: [
        {
          source: "/api/:path*",
          destination: `${backendUrl}/api/:path*`,
        },
      ],
    };
  },
  async headers() {
    const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim();
    if (!allowedOrigin) return [];

    // Allow explicit cross-origin API calls only when ALLOWED_ORIGIN is configured
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Credentials", value: "true" },
          { key: "Access-Control-Allow-Origin", value: allowedOrigin },
          { key: "Access-Control-Allow-Methods", value: "GET,OPTIONS,PATCH,DELETE,POST,PUT" },
          {
            key: "Access-Control-Allow-Headers",
            value:
              "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, X-BYOK-Key, X-BYOK-BaseURL, X-BYOK-Model, X-BYOK-Provider",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
