import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  pageExtensions:
    process.env.NODE_ENV === "development"
      ? ["dev.js", "tsx", "ts", "jsx", "js"]
      : ["tsx", "ts", "jsx", "js"],
  typescript: {
    tsconfigPath:
      process.env.NODE_ENV === "development" ? "tsconfig.json" : "tsconfig.build.json",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
