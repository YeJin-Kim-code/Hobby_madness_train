import {
    defineConfig,
    mergeConfig,
    configDefaults,
} from "vitest/config";

import viteConfig from "./vite.config";

export default defineConfig(async () => {
    const baseConfig = await viteConfig;

    return mergeConfig(
        baseConfig,
        defineConfig({
            test: {
                environment: "jsdom",

                env: {
                    VITE_API_URL: "http://localhost:5173/api",
                },

                environmentOptions: {
                    jsdom: {
                        url: "http://localhost:5173/",
                    },
                },

                setupFiles: [
                    "./tests/setup.ts",
                ],

                globals: false,

                include: [
                    "src/**/*.{test,spec}.{ts,tsx}",
                    "tests/**/*.{test,spec}.{ts,tsx}",
                ],

                exclude: [
                    ...configDefaults.exclude,
                    "tests/e2e/**",
                    "e2e/**",
                    "**/*.e2e.test.*",
                    "**/*.e2e.spec.*",
                ],

                clearMocks: true,

                restoreMocks: true,

                isolate: true,

                passWithNoTests: false,

                coverage: {
                    enabled: false,

                    provider: "v8",

                    reportsDirectory: "./coverage",

                    reporter: [
                        "text",
                        "html",
                        "json-summary",
                        "lcov",
                    ],

                    include: [
                        "src/**/*.{ts,tsx}",
                    ],

                    exclude: [
                        "src/**/*.d.ts",
                        "src/**/*.test.*",
                        "src/**/*.spec.*",
                        "src/**/*.e2e.*",
                    ],

                    clean: true,
                },
            },
        }),
    );
});