"use strict";

const fs = require("node:fs");
const path = require("node:path");

const backendRoot = path.resolve(__dirname, "../..");

process.chdir(backendRoot);

const localHosts = new Set([
    "localhost",
    "127.0.0.1",
    "::1",
]);

const expectedDatabase = "hobbystamp_test";

const accessTokenTtl =
    process.env.HOBBYSTAMP_E2E_ACCESS_TOKEN_TTL_SECONDS
    ?? "900";

if (
    !["900", "60"].includes(accessTokenTtl)
) {
    throw new Error(
        "Unsupported E2E access token lifetime",
    );
}


let source;
let server;
let stage = "initialization";

async function closeResources() {
    if (server && server.listening) {
        await new Promise(resolve => {
            server.close(resolve);

            if (
                typeof server.closeAllConnections === "function"
            ) {
                server.closeAllConnections();
            }
        });
    }

    if (source && source.isInitialized) {
        await source.destroy();
    }
}

async function main() {
    stage = "test environment parsing";

    process.env.NODE_ENV = "test";

    const dotenv = require("dotenv");

    require("ts-node").register({
        project: path.join(
            backendRoot,
            "tsconfig.test.json",
        ),
    });

    const {
        parseTestEnvironment,
    } = require("../setup/test-env.setup.ts");

    const raw = dotenv.parse(
        fs.readFileSync(
            path.join(backendRoot, ".env.test"),
        ),
    );

    const config = parseTestEnvironment(raw);

    if (
        config.TEST_DB_DATABASE !== expectedDatabase
    ) {
        throw new Error("Non-test database rejected");
    }

    if (!localHosts.has(config.TEST_DB_HOST)) {
        throw new Error("Non-local database rejected");
    }

    const preserved = {};

    for (const key of [
        "PATH",
        "SystemRoot",
        "SYSTEMROOT",
        "WINDIR",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "COMSPEC",
    ]) {
        if (process.env[key] !== undefined) {
            preserved[key] = process.env[key];
        }
    }

    const caPath =
        "C:/ProgramData/MySQL/MySQL Server 8.0/Data/ca.pem";

    if (!fs.existsSync(caPath)) {
        throw new Error("Test database TLS CA missing");
    }

    process.env = {
        ...preserved,

        NODE_ENV: "test",

        DB_HOST: config.TEST_DB_HOST,
        DB_PORT: String(config.TEST_DB_PORT),

        DB_DATABASE: expectedDatabase,

        DB_USERNAME: config.TEST_DB_USERNAME,
        DB_USER: config.TEST_DB_USERNAME,
        DB_PASSWORD: config.TEST_DB_PASSWORD,

        DB_SSL_CA_PATH: caPath,

        JWT_SECRET: config.TEST_JWT_SECRET,

        JWT_ISSUER: "hobbystamp-e2e-test",
        JWT_AUDIENCE: "hobbystamp-e2e-client",

        ACCESS_TOKEN_TTL_SECONDS: accessTokenTtl,
        REFRESH_TOKEN_TTL_SECONDS: "604800",

        FRONTEND_URL: "http://localhost:5173",

        AI_ENABLED: "false",

        LOG_LEVEL: "silent",
        DOTENV_CONFIG_QUIET: "true",

        NO_COLOR: "1",
    };

    // Test-only provider substitution.
    // Fixture resets must not enable AI execution.
    if (!process.argv.includes("--reset-fixtures")) {
        require("./e2e-ai-provider.cjs")
            .installE2eAiProvider();
    }

    // Prevent production .env loading.
    dotenv.config = () => ({
        parsed: {},
    });

    stage = "compiled database configuration";

    const {
        AppDataSource,
    } = require("../../dist/config/data-source.js");

    source = AppDataSource;

    const options = source.options;

    if (
        options.database !== expectedDatabase ||
        !localHosts.has(options.host) ||
        options.url ||
        options.synchronize === true ||
        options.dropSchema === true ||
        options.migrationsRun === true
    ) {
        throw new Error("Unsafe database options rejected");
    }

    const entityDirectory = path.join(
        backendRoot,
        "dist/entities",
    );

    const entityPaths = fs
        .readdirSync(entityDirectory)
        .filter(name => name.endsWith(".entity.js"))
        .map(name =>
            path
                .join(entityDirectory, name)
                .replace(/\\/g, "/")
        );

    if (entityPaths.length === 0) {
        throw new Error("Compiled entities missing");
    }

    source.setOptions({
        entities: entityPaths,
        synchronize: false,
        dropSchema: false,
        migrationsRun: false,
    });

    stage = "safe database initialization";

    const {
        initializeSafeTestDatabase,
    } = require("../setup/test-db-safety.setup.ts");

    await initializeSafeTestDatabase(
        source,
        raw,
    );

    stage = "database identity and TLS verification";

    const identity = await source.query(
        "SELECT DATABASE() AS databaseName",
    );

    if (
        identity[0]?.databaseName !== expectedDatabase
    ) {
        throw new Error("Connected database identity mismatch");
    }

    const tls = await source.query(
        "SHOW SESSION STATUS LIKE 'Ssl_cipher'",
    );

    if (!tls[0]?.Value) {
        throw new Error("TLS connection required");
    }

    console.log("PASS: Local dedicated test database");
    console.log("PASS: Actual database identity");
    console.log("PASS: Database TLS connection");


    // ST-839: dedicated E2E database reset mode.
    if (process.argv.includes("--reset-fixtures")) {
        stage = "load Vitest-independent cleanup helper";

        const {
            cleanTestDatabase,
        } = require("../setup/test-db-cleanup.setup.ts");

        const {
            assertSafeConnectedDatabase,
        } = require("../setup/test-db-safety.setup.ts");

        const {
            seedHobbies,
        } = require("../../dist/seeds/hobby.seed.js");

        const lockName =
            "hobbystamp_test:lifecycle:v1";

        const runner = source.createQueryRunner();

        let lockHeld = false;

        try {
            stage = "connect fixture reset lock runner";

            await runner.connect();

            const identity = await runner.query(
                "SELECT DATABASE() AS databaseName, " +
                "CURRENT_USER() AS accountName",
            );

            assertSafeConnectedDatabase(identity);

            const tls = await runner.query(
                "SHOW SESSION STATUS LIKE 'Ssl_cipher'",
            );

            if (!tls[0]?.Value) {
                throw new Error(
                    "Fixture reset requires TLS",
                );
            }

            stage = "acquire test database advisory lock";

            const acquired = await runner.query(
                "SELECT GET_LOCK(?, 5) AS acquired",
                [lockName],
            );

            if (
                Number(acquired[0]?.acquired) !== 1
            ) {
                throw new Error(
                    "Test lifecycle lock unavailable",
                );
            }

            lockHeld = true;

            const owned = await runner.query(
                "SELECT IS_USED_LOCK(?) = " +
                "CONNECTION_ID() AS owned",
                [lockName],
            );

            if (
                Number(owned[0]?.owned) !== 1
            ) {
                throw new Error(
                    "Fixture reset lock ownership lost",
                );
            }

            console.log(
                "PASS: Test lifecycle advisory lock",
            );

            stage = "transactional test data cleanup";

            const reset = await cleanTestDatabase(
                source,
                raw,
            );

            if (
                reset.tables !== 15 ||
                reset.remaining !== 0 ||
                reset.migrations <= 0
            ) {
                throw new Error(
                    "Unexpected cleanup result",
                );
            }

            console.log(
                "Verified cleanup tables: " +
                reset.tables,
            );

            console.log(
                "Preserved migrations: " +
                reset.migrations,
            );

            console.log(
                "Remaining rows before baseline seed: " +
                reset.remaining,
            );

            console.log(
                "PASS: Transactional test data cleanup",
            );

            stage = "baseline hobby seeding";

            await seedHobbies();

            const userCount = await source
                .getRepository("User")
                .count();

            const hobbyCount = await source
                .getRepository("Hobby")
                .count();

            if (userCount !== 0) {
                throw new Error(
                    "Test account reset incomplete",
                );
            }

            if (hobbyCount === 0) {
                throw new Error(
                    "Baseline hobby fixtures missing",
                );
            }

            console.log(
                "Verified user count: " +
                userCount,
            );

            console.log(
                "Baseline hobby count: " +
                hobbyCount,
            );

            console.log(
                "PASS: Baseline fixture integrity",
            );
        } finally {
            try {
                if (lockHeld) {
                    const released =
                        await runner.query(
                            "SELECT RELEASE_LOCK(?) AS released",
                            [lockName],
                        );

                    if (
                        Number(released[0]?.released) !== 1
                    ) {
                        throw new Error(
                            "Fixture reset lock release failed",
                        );
                    }
                }
            } finally {
                await runner.release();
            }
        }

        console.log(
            "PASS: Test lifecycle advisory lock released",
        );

        await closeResources();

        console.log(
            "PASS: Dedicated E2E fixture reset",
        );

        return;
    }


    stage = "compiled Express application";

    const app = require("../../dist/app.js").default;

    if (typeof app !== "function") {
        throw new Error("Invalid Express application");
    }

    if (
        require("../../dist/config/data-source.js")
            .AppDataSource !== source
    ) {
        throw new Error("Application database identity mismatch");
    }

    stage = "loopback HTTP server";

    await new Promise((resolve, reject) => {
        server = app.listen(
            3101,
            "127.0.0.1",
        );

        server.once("error", reject);
        server.once("listening", resolve);
    });

    console.log("PASS: Real compiled Express application");
    console.log("PASS: E2E backend listening on localhost:3101");
}

async function shutdown() {
    try {
        await closeResources();
        process.exitCode = 0;
    } catch {
        process.exitCode = 1;
    }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

main().catch(async error => {
    console.error(
        "E2E backend startup failed at stage: " +
        stage +
        " (" +
        (error?.name || "Error") +
        ")",
    );

    try {
        await closeResources();
    } finally {
        process.exitCode = 1;
    }
});