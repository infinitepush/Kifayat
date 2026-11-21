import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    // If BACKEND_URL / NEXT_PUBLIC_BACKEND_URL is set (or running on Vercel), proxy /api/* to Render
    const backendUrl =
      process.env.BACKEND_URL ||
      process.env.NEXT_PUBLIC_BACKEND_URL ||
      (process.env.VERCEL ? "https://kifayat-d30b.onrender.com" : undefined);

    if (!backendUrl) return [];

    // Use beforeFiles so the proxy takes priority over local filesystem API routes on Vercel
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
    // Allow cross-origin API calls (when frontend and backend are hosted on separate domains)
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Credentials", value: "true" },
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET,OPTIONS,PATCH,DELETE,POST,PUT" },
          {
            key: "Access-Control-Allow-Headers",
            value:
              "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, X-BYOK-Key, X-BYOK-BaseURL",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
