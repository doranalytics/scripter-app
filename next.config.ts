import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async redirects() {
    // The phone used to have its own page. It is the same page now.
    return [{ source: "/phone", destination: "/", permanent: false }];
  },
};

export default nextConfig;
