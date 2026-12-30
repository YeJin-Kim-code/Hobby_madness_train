import { defineConfig } from "vitest/config";
import ts from "typescript";

export default defineConfig({
  plugins: [
    {
      name: "hobbystamp-typescript-metadata",
      enforce: "pre",
      transform(code, id) {
        const filename = id.split("?")[0];

        if (
          !filename ||
          !filename.endsWith(".ts") ||
          filename.endsWith(".d.ts") ||
          filename.includes("node_modules")
        ) {
          return null;
        }

        const result = ts.transpileModule(code, {
          fileName: filename,
          compilerOptions: {
            target: ts.ScriptTarget.ESNext,
            module: ts.ModuleKind.ESNext,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
            sourceMap: true,
            inlineSources: true,
            verbatimModuleSyntax: false
          }
        });

        return {
          code: result.outputText,
          map: result.sourceMapText ?? null
        };
      }
    }
  ],
  test: {
    // Explicit test execution safety policy
    maxWorkers: 1,
    isolate: true,
    retry: 0,
    allowOnly: false,
    passWithNoTests: false,
    reporters: ["default"],
    coverage: {
      provider: "v8",
      enabled: false,
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.d.ts",
        "src/migrations/**",
        "src/server.ts"
      ],
      reporter: [
        "text",
        "html",
        "json",
        "json-summary",
        "lcov"
      ],
      reportsDirectory: "./coverage",
      clean: true
    },
    environment: "node",
    setupFiles: ["./tests/setup/test-network-guard.setup.ts"],
    globals: false,
    include: [
      "tests/**/*.unit.test.ts",
      "tests/**/*.integration.test.ts",
      "tests/**/*.smoke.test.ts"
    ],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**"
    ],
    fileParallelism: false,
    clearMocks: true,
    restoreMocks: true,
    testTimeout: 15000,
    hookTimeout: 30000
  }
});
