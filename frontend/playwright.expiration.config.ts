import { defineConfig } from "@playwright/test";

import baseConfig from "./playwright.config";

const servers = baseConfig.webServer;

if (!Array.isArray(servers)) {
    throw new Error(
        "E2E web servers missing",
    );
}

if (
    servers.filter(
        server =>
            server.name ===
            "HobbyStamp E2E Backend",
    ).length !== 1
) {
    throw new Error(
        "Expected isolated E2E backend missing",
    );
}

export default defineConfig({
    ...baseConfig,

    testMatch:
        "**/access-token-expiration.e2e.spec.ts",

    testIgnore: [],

    timeout: 120000,

    outputDir:
        "test-results/expiration",

    reporter: [
        ["list"],
        [
            "html",
            {
                open: "never",

                outputFolder:
                    "playwright-report/expiration",
            },
        ],
    ],

    webServer: servers.map(server => {
        if (
            server.name !==
            "HobbyStamp E2E Backend"
        ) {
            return server;
        }

        return {
            ...server,

            env: {
                ...server.env,

                HOBBYSTAMP_E2E_ACCESS_TOKEN_TTL_SECONDS:
                    "60",
            },
        };
    }),
});