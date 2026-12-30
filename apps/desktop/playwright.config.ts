import { defineConfig } from "@playwright/test";

// Drives the built app (dist, dist-electron): run `npm run test:e2e` from the repo root.
export default defineConfig({
  testDir: "e2e",
  // One app at a time: parallel Electron windows steal each other's focus.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results",
  use: { trace: "retain-on-failure" },
});
