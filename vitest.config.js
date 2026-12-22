import { defineConfig } from "vitest/config";

// Frontend unit tests only. The server keeps its own `node --test` suite in
// server/test so API tests stay independent of Vite/React tooling.
export default defineConfig({
  test: {
    include: ["src/**/*.test.{js,jsx}"],
    environment: "node",
    restoreMocks: true,
  },
});
