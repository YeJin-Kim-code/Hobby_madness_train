import {
    afterEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    Agent,
    createServer,
    get,
    type Server,
    type RequestListener,
} from "node:http";

import type { Socket } from "node:net";

import {
    createGracefulShutdown,
} from "../../../src/utils/graceful-shutdown.util";

function deferred() {
    let resolve!: () => void;

    const promise = new Promise<void>((done) => {
        resolve = done;
    });

    return {
        promise,
        resolve,
    };
}

interface HttpResult {
    status: number | undefined;
    body: string;
}

describe("Graceful shutdown integration", () => {
    const servers = new Set<Server>();
    const agents = new Set<Agent>();

    async function startServer(
        listener: RequestListener,
    ): Promise<{
        server: Server;
        port: number;
    }> {
        const server = createServer(listener);

        servers.add(server);

        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);

            server.listen(
                0,
                "127.0.0.1",
                () => {
                    server.removeListener(
                        "error",
                        reject,
                    );

                    resolve();
                },
            );
        });

        const address = server.address();

        if (
            !address ||
            typeof address === "string"
        ) {
            throw new Error(
                "Invalid test server address",
            );
        }

        return {
            server,
            port: address.port,
        };
    }

    function request(
        port: number,
        path: string,
        agent: Agent | false = false,
        onSocket?: (socket: Socket) => void,
    ): Promise<HttpResult> {
        return new Promise((resolve, reject) => {
            const req = get(
                {
                    hostname: "127.0.0.1",
                    port,
                    path,
                    agent,
                },
                (res) => {
                    let body = "";

                    res.setEncoding("utf8");

                    res.on("data", (chunk: string) => {
                        body += chunk;
                    });

                    res.once("error", reject);

                    res.once("end", () => {
                        resolve({
                            status: res.statusCode,
                            body,
                        });
                    });
                },
            );

            if (onSocket) {
                req.once("socket", onSocket);
            }

            req.once("error", reject);

            req.setTimeout(4000, () => {
                req.destroy(
                    new Error("Test request timeout"),
                );
            });
        });
    }

    afterEach(async () => {
        for (const agent of agents) {
            agent.destroy();
        }

        agents.clear();

        for (const server of servers) {
            if (server.listening) {
                const closed = new Promise<void>(
                    (resolve) => {
                        server.close(() => resolve());
                    },
                );

                server.closeAllConnections();

                await closed;
            } else {
                server.closeAllConnections();
            }
        }

        servers.clear();

        vi.restoreAllMocks();
    });

    it(
        "waits for startup and background cleanup before closing the database",
        async () => {
            const startup = deferred();
            const background = deferred();
            const backgroundStarted = deferred();

            const events: string[] = [];

            const closeDatabase = vi.fn(async () => {
                events.push("database.closed");
            });

            const exit = vi.fn((code: number) => {
                events.push(`exit.${code}`);
            });

            const shutdown = createGracefulShutdown({
                getServer: () => undefined,

                waitForStartup: async () => {
                    await startup.promise;

                    events.push("startup.completed");
                },

                stopBackgroundJobs: async () => {
                    events.push("background.started");

                    backgroundStarted.resolve();

                    await background.promise;

                    events.push("background.stopped");
                },

                closeDatabase,
                exit,
            });

            const task = shutdown("SIGTERM");

            try {
                await backgroundStarted.promise;

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .not.toHaveBeenCalled();

                startup.resolve();

                await vi.waitFor(() => {
                    expect(events).toContain(
                        "startup.completed",
                    );
                });

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .not.toHaveBeenCalled();

                background.resolve();

                await task;

                expect(events).toEqual([
                    "background.started",
                    "startup.completed",
                    "background.stopped",
                    "database.closed",
                    "exit.0",
                ]);

                expect(closeDatabase)
                    .toHaveBeenCalledTimes(1);

                expect(exit)
                    .toHaveBeenCalledWith(0);
            } finally {
                startup.resolve();
                background.resolve();

                await task;
            }
        },
    );

    it(
        "coalesces repeated shutdown requests into one task",
        async () => {
            const gate = deferred();

            const stopBackgroundJobs = vi.fn(
                async () => {
                    await gate.promise;
                },
            );

            const closeDatabase = vi.fn(
                async () => {},
            );

            const exit = vi.fn();

            const shutdown = createGracefulShutdown({
                getServer: () => undefined,
                stopBackgroundJobs,
                closeDatabase,
                exit,
            });

            const first = shutdown("SIGTERM");

            const second = shutdown("SIGINT");

            const third = shutdown(
                "duplicate_request",
                1,
            );

            try {
                expect(second).toBe(first);
                expect(third).toBe(first);

                await vi.waitFor(() => {
                    expect(stopBackgroundJobs)
                        .toHaveBeenCalledTimes(1);
                });

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .not.toHaveBeenCalled();

                gate.resolve();

                await Promise.all([
                    first,
                    second,
                    third,
                ]);

                expect(stopBackgroundJobs)
                    .toHaveBeenCalledTimes(1);

                expect(closeDatabase)
                    .toHaveBeenCalledTimes(1);

                expect(exit)
                    .toHaveBeenCalledTimes(1);

                expect(exit)
                    .toHaveBeenCalledWith(0);

                expect(shutdown("late_request"))
                    .toBe(first);

                expect(exit)
                    .toHaveBeenCalledTimes(1);
            } finally {
                gate.resolve();

                await first;
            }
        },
    );

    it(
        "drains active HTTP requests closes idle keep-alive connections and blocks new connections",
        async () => {
            const activeEntered = deferred();
            const releaseActive = deferred();
            const idleClosed = deferred();

            const {
                server,
                port,
            } = await startServer((req, res) => {
                if (req.url === "/active") {
                    activeEntered.resolve();

                    void releaseActive.promise.then(() => {
                        if (!res.destroyed) {
                            res.end("active completed");
                        }
                    });

                    return;
                }

                res.end("idle completed");
            });

            const agent = new Agent({
                keepAlive: true,
                maxSockets: 1,
            });

            agents.add(agent);

            const idleResponse = await request(
                port,
                "/idle",
                agent,
                (socket) => {
                    socket.once(
                        "close",
                        idleClosed.resolve,
                    );
                },
            );

            expect(idleResponse).toEqual({
                status: 200,
                body: "idle completed",
            });

            const activeResponse = request(
                port,
                "/active",
            );

            void activeResponse.catch(() => {});

            await activeEntered.promise;

            const stopBackgroundJobs = vi.fn(
                async () => {},
            );

            const closeDatabase = vi.fn(
                async () => {},
            );

            const exit = vi.fn();

            const forceClose = vi.spyOn(
                server,
                "closeAllConnections",
            );

            const shutdown = createGracefulShutdown({
                getServer: () => server,
                stopBackgroundJobs,
                closeDatabase,
                exit,
            });

            const task = shutdown("SIGTERM");

            try {
                await vi.waitFor(() => {
                    expect(server.listening)
                        .toBe(false);
                });

                await idleClosed.promise;

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .not.toHaveBeenCalled();

                await expect(
                    request(port, "/new"),
                ).rejects.toMatchObject({
                    code: "ECONNREFUSED",
                });

                releaseActive.resolve();

                await expect(activeResponse)
                    .resolves.toEqual({
                        status: 200,
                        body: "active completed",
                    });

                await task;

                expect(stopBackgroundJobs)
                    .toHaveBeenCalledTimes(1);

                expect(closeDatabase)
                    .toHaveBeenCalledTimes(1);

                expect(forceClose)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .toHaveBeenCalledTimes(1);

                expect(exit)
                    .toHaveBeenCalledWith(0);
            } finally {
                releaseActive.resolve();

                agent.destroy();

                await activeResponse.catch(() => {});

                await task;
            }
        },
    );

    it(
        "preserves the nonzero startup failure exit code without a listening server",
        async () => {
            const stopBackgroundJobs = vi.fn(
                async () => {},
            );

            const closeDatabase = vi.fn(
                async () => {},
            );

            const exit = vi.fn();

            const shutdown = createGracefulShutdown({
                getServer: () => undefined,
                stopBackgroundJobs,
                closeDatabase,
                exit,
            });

            await shutdown(
                "startup_failure",
                1,
            );

            expect(stopBackgroundJobs)
                .toHaveBeenCalledTimes(1);

            expect(closeDatabase)
                .toHaveBeenCalledTimes(1);

            expect(exit)
                .toHaveBeenCalledTimes(1);

            expect(exit)
                .toHaveBeenCalledWith(1);
        },
    );

    it(
        "reports a background cleanup failure as an unsuccessful shutdown",
        async () => {
            const stopBackgroundJobs = vi.fn(
                async () => {
                    throw new Error(
                        "Synthetic background failure",
                    );
                },
            );

            const closeDatabase = vi.fn(
                async () => {},
            );

            const exit = vi.fn();

            const shutdown = createGracefulShutdown({
                getServer: () => undefined,
                stopBackgroundJobs,
                closeDatabase,
                exit,
            });

            await shutdown("SIGTERM");

            expect(stopBackgroundJobs)
                .toHaveBeenCalledTimes(1);

            expect(closeDatabase)
                .not.toHaveBeenCalled();

            expect(exit)
                .toHaveBeenCalledTimes(1);

            expect(exit)
                .toHaveBeenCalledWith(1);
        },
    );

    it(
        "reports database close failure without repeating cleanup",
        async () => {
            const stopBackgroundJobs = vi.fn(
                async () => {},
            );

            const closeDatabase = vi.fn(
                async () => {
                    throw new Error(
                        "Synthetic database close failure",
                    );
                },
            );

            const exit = vi.fn();

            const shutdown = createGracefulShutdown({
                getServer: () => undefined,
                stopBackgroundJobs,
                closeDatabase,
                exit,
            });

            const task = shutdown("SIGTERM");

            await task;

            await shutdown("SIGINT");

            expect(stopBackgroundJobs)
                .toHaveBeenCalledTimes(1);

            expect(closeDatabase)
                .toHaveBeenCalledTimes(1);

            expect(exit)
                .toHaveBeenCalledTimes(1);

            expect(exit)
                .toHaveBeenCalledWith(1);
        },
    );

    it(
        "force closes unfinished HTTP connections when the shutdown deadline expires",
        async () => {
            const entered = deferred();
            const exited = deferred();

            const {
                server,
                port,
            } = await startServer(() => {
                entered.resolve();
            });

            const pending = request(
                port,
                "/unfinished",
            ).then(
                (response) => ({
                    ok: true as const,
                    response,
                }),

                (error: unknown) => ({
                    ok: false as const,
                    error,
                }),
            );

            await entered.promise;

            const forceClose = vi.spyOn(
                server,
                "closeAllConnections",
            );

            const closeDatabase = vi.fn(
                async () => {},
            );

            const exit = vi.fn((code: number) => {
                expect(code).toBe(1);

                exited.resolve();
            });

            const shutdown = createGracefulShutdown({
                getServer: () => server,
                stopBackgroundJobs: async () => {},
                closeDatabase,
                timeoutMs: 250,
                exit,
            });

            const task = shutdown("SIGTERM");

            try {
                await exited.promise;

                const result = await pending;

                expect(result.ok).toBe(false);

                await task;

                expect(forceClose)
                    .toHaveBeenCalledTimes(1);

                expect(server.listening)
                    .toBe(false);

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .toHaveBeenCalledTimes(1);

                expect(exit)
                    .toHaveBeenCalledWith(1);
            } finally {
                server.closeAllConnections();

                await pending;

                await task;
            }
        },
    );

    it(
        "does not resume database shutdown or exit twice after a startup wait timeout",
        async () => {
            const startup = deferred();
            const exited = deferred();

            const stopBackgroundJobs = vi.fn(
                async () => {},
            );

            const closeDatabase = vi.fn(
                async () => {},
            );

            const exit = vi.fn(() => {
                exited.resolve();
            });

            const shutdown = createGracefulShutdown({
                getServer: () => undefined,

                waitForStartup: () => startup.promise,

                stopBackgroundJobs,
                closeDatabase,
                timeoutMs: 100,
                exit,
            });

            const task = shutdown("SIGTERM");

            try {
                await exited.promise;

                expect(exit)
                    .toHaveBeenCalledWith(1);

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                startup.resolve();

                await task;

                expect(stopBackgroundJobs)
                    .toHaveBeenCalledTimes(1);

                expect(closeDatabase)
                    .not.toHaveBeenCalled();

                expect(exit)
                    .toHaveBeenCalledTimes(1);
            } finally {
                startup.resolve();

                await task;
            }
        },
    );
});