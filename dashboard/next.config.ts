import path from "node:path";
import type { NextConfig } from "next";

// The repo root: lib/sources/states.ts imports ../herdr/mods/cto-board/parse.js from outside dashboard/.
const root = path.resolve(process.cwd(), "..");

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
