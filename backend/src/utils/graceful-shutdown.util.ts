import type { Server } from "node:http";
import { logger } from "./logger";
import { serializeError } from "./error-serializer";

export interface ShutdownOptions {
    getServer(): Server | undefined;
    stopBackgroundJobs(): Promise<void>;
    closeDatabase(): Promise<void>;
    waitForStartup?(): Promise<void>;
    timeoutMs?: number;
    exit?: (code: number) => void;
}

export function createGracefulShutdown(
    options: ShutdownOptions,
) {
    let task: Promise<void> | undefined;

    const exit = options.exit ??
        ((code: number) => process.exit(code));

    const timeoutMs = options.timeoutMs ?? 10000;

    function shutdown(
        reason: string,
        initialExitCode = 0,
    ): Promise<void> {
        if (task) return task;

        task = Promise.resolve().then(async () => {
            let finished = false;

            let idleSweep:
                ReturnType<typeof setInterval> | undefined;

            const finish = (code: number): void => {
                if (finished) return;

                finished = true;
                clearTimeout(timer);

                if (idleSweep) {
                    clearInterval(idleSweep);
                }

                try {
                    logger.flush();
                } finally {
                    exit(code);
                }
            };

            const timer = setTimeout(() => {
                try {
                    logger.error(
                        { event: "server.shutdown.timeout" },
                        "Shutdown deadline exceeded",
                    );

                    options.getServer()?.closeAllConnections();
                } finally {
                    finish(1);
                }
            }, timeoutMs);

            try {
                logger.info(
                    {
                        event: "server.shutdown.started",
                        reason,
                    },
                    "Server shutdown started",
                );

                const background = Promise.resolve()
                    .then(() => options.stopBackgroundJobs())
                    .then(
                        () => ({ ok: true as const }),
                        error => ({ ok: false as const, error }),
                    );

                await options.waitForStartup?.();

                if (finished) return;

                const server = options.getServer();

                if (server?.listening) {
                    await new Promise<void>((resolve, reject) => {
                        server.close(error => {
                            if (idleSweep) {
                                clearInterval(idleSweep);
                            }

                            if (error) reject(error);
                            else resolve();
                        });

                        server.closeIdleConnections();

                        idleSweep = setInterval(() => {
                            server.closeIdleConnections();
                        }, 25);
                    });
                }

                const backgroundResult = await background;

                if (!backgroundResult.ok) {
                    throw backgroundResult.error;
                }

                if (finished) return;

                await options.closeDatabase();

                if (finished) return;

                logger.info(
                    {
                        event: "server.shutdown.completed",
                        exitCode: initialExitCode,
                    },
                    "Server shutdown completed",
                );

                finish(initialExitCode);

            } catch (error) {
                if (finished) return;

                const safe = serializeError(error);

                try {
                    logger.error(
                        {
                            event: "server.shutdown.failed",
                            errorType: safe.type,
                            errorCode: safe.code,
                        },
                        "Server shutdown failed",
                    );
                } finally {
                    finish(1);
                }
            }
        });

        return task;
    }

    return shutdown;
}
