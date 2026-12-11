import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const fx = fileURLToPath(new URL("./test/fixtures/", import.meta.url));

// Every root comes from env, so the tests read only the fixtures.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    env: {
      TZ: "Etc/GMT+3", // fixed -03:00: local times in the state files parse the same everywhere
      JIDOKA_WORKFLOWS: `${fx}workflows`,
      JIDOKA_VAULT: `${fx}vault`,
      JIDOKA_CLAUDE_HOMES: `${fx}claude-home-a,${fx}claude-home-b`,
    },
  },
});
