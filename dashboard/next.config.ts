import type { NextConfig } from "next";

// The app's own folder: nothing is imported from outside dashboard/.
const root = process.cwd();

const nextConfig: NextConfig = {
  outputFileTracingRoot: root,
  turbopack: {
    root,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
