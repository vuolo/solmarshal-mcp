import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/cli.ts"],
      reporter: ["text-summary", "text", "json-summary"],
      reportsDirectory: "coverage",
      // Enforced gate. Raise these as coverage grows, never lower them.
      thresholds: {
        statements: 75,
        branches: 62,
        functions: 85,
        lines: 78,
      },
    },
  },
});
