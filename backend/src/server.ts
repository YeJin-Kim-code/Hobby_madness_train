import { startRateLimitCleanup } from "./services/rate-limit-cleanup.service";
import type { RateLimitCleanupHandle } from "./services/rate-limit-cleanup.service";
import "dotenv/config";
import {
    validateStartupEnvironment,
    validateDatabaseSafety,
} from "./config/env.config";
import type { Server } from "node:http";
import { installFatalProcessHandlers } from "./utils/process-fatal.util";
import { createGracefulShutdown } from "./utils/graceful-shutdown.util";
import { serializeError } from "./utils/error-serializer";
import { logger } from "./utils/logger";
import app from "./app";
import { AppDataSource } from "./config/data-source";
import { seedHobbies } from "./seeds/hobby.seed";
import {
    startIdempotencyCleanup,
    type IdempotencyCleanupController,
} from "./services/idempotency.service";

installFatalProcessHandlers();

let server: Server | undefined;
let cleanup: IdempotencyCleanupController | undefined;
let stopping = false;
let startup: Promise<void> = Promise.resolve();

const shutdown = createGracefulShutdown({
    getServer: () => server,

    waitForStartup: () => startup.catch(() => {}),

    async stopBackgroundJobs() {
        await stopCombinedCleanup(cleanup);
    },

    async closeDatabase() {
        if (AppDataSource.isInitialized) {
            await AppDataSource.destroy();
        }
    },
});

function requestShutdown(signal: string): void {
    stopping = true;
    void shutdown(signal);
}

process.on("SIGINT", () => requestShutdown("SIGINT"));
process.on("SIGTERM", () => requestShutdown("SIGTERM"));

startup = (async () => {
    validateStartupEnvironment(process.env);

        validateDatabaseSafety(AppDataSource.options, process.env.NODE_ENV);

        await AppDataSource.initialize();

    logger.info(
        { event: "db.connection.established" },
        "Database connected",
    );

    if (stopping) return;

    await seedHobbies();

    if (stopping) return;

    await new Promise<void>((resolve, reject) => {
        server = app.listen(3000);

        server.once("error", reject);

        server.once("listening", () => {
            server?.removeListener("error", reject);
            resolve();
        });
    });

    if (stopping) return;

    cleanup = startCombinedCleanup(
        AppDataSource.manager,
    );

    logger.info(
        { event: "server.started" },
        "Server running",
    );
})();

void startup.catch(error => {
    if (stopping) return;

    const safe = serializeError(error);

    logger.error(
        {
            event: AppDataSource.isInitialized
                ? "app.startup.failed"
                : "db.connection.failed",
            errorType: safe.type,
            errorCode: safe.code,
        },
        "Application startup failed",
    );

    stopping = true;

    void shutdown("startup_failure", 1);
});


let rateLimitCleanup: RateLimitCleanupHandle | undefined;

function startCombinedCleanup(
    manager: Parameters<typeof startIdempotencyCleanup>[0],
): ReturnType<typeof startIdempotencyCleanup> {
    const handle = startIdempotencyCleanup(manager);

    try {
        rateLimitCleanup = startRateLimitCleanup(manager);
        return handle;
    } catch (error) {
        void handle.stop().catch(() => undefined);
        throw error;
    }
}

async function stopCombinedCleanup(
    handle: ReturnType<typeof startIdempotencyCleanup> | undefined,
): Promise<void> {
    const results = await Promise.allSettled([
        Promise.resolve().then(() => handle?.stop()),
        Promise.resolve().then(() => rateLimitCleanup?.stop()),
    ]);

    if (results.some(result => result.status === "rejected")) {
        throw new Error("Background cleanup shutdown failed");
    }
}
