import { defineConfig, devices } from "@playwright/test";

export default defineConfig({

    // ST-838: isolated local E2E environment.
    webServer: [
        {
            name: "HobbyStamp E2E Backend",

            cwd: "../backend",

            command: "node tests/e2e/e2e-server.cjs",

            env: {
                HOBBYSTAMP_E2E_ACCESS_TOKEN_TTL_SECONDS: "900",
            },


            url: "http://127.0.0.1:3101/ready",

            reuseExistingServer: false,

            timeout: 120000,

            stdout: "pipe",

            stderr: "pipe",
        },
        {
            name: "HobbyStamp E2E Frontend",

            cwd: ".",

            command:
                "node node_modules/vite/bin/vite.js --host localhost --port 5173 --strictPort --mode e2e",

            url: "http://localhost:5173",

            reuseExistingServer: false,

            timeout: 120000,

            env: {
                NODE_ENV: "development",

                VITE_API_URL:
                    "http://localhost:3101/api",
            },

            stdout: "pipe",

            stderr: "pipe",
        },
    ],

    testDir: "./tests/e2e",

    testMatch: "**/*.e2e.spec.ts",
    testIgnore: "**/access-token-expiration.e2e.spec.ts",

    fullyParallel: false,

    workers: 1,

    forbidOnly: true,

    retries: 0,

    timeout: 30000,

    expect: {
        timeout: 5000,
    },

    reporter: [
        ["list"],
        [
            "html",
            {
                open: "never",
                outputFolder: "playwright-report",
            },
        ],
    ],

    outputDir: "test-results",

    use: {
        baseURL: "http://localhost:5173",

        headless: true,

        actionTimeout: 10000,

        navigationTimeout: 15000,

        trace: "retain-on-failure",

        screenshot: "only-on-failure",

        video: "retain-on-failure",
    },

    projects: [
        {
            name: "chromium",

            use: {
                ...devices["Desktop Chrome"],
            },
        },
    ],
});