import path from "node:path";
import { createRequire } from "node:module";

import express from "express";

import type {
    Response as HttpResponse,
} from "supertest";

import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    useRealTestApplication,
} from "../../helpers/real-app.helper";

import {
    createHttpTestClient,
} from "../../helpers/http-client.helper";

const loadCompiled = createRequire(
    path.resolve("package.json"),
);

const PRIVATE_ERROR =
    "fixture-private-database-error-not-real";

function expectMinimalResponse(
    response: HttpResponse,
    httpStatus: number,
    state: "ok" | "ready" | "not_ready",
): void {
    expect(response.status)
        .toBe(httpStatus);

    expect(response.body)
        .toEqual({
            status: state,
        });

    expect(
        response.headers["cache-control"],
    ).toBe("no-store");

    expect(
        response.headers["x-request-id"],
    ).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    expect(
        response.headers["x-powered-by"],
    ).toBeUndefined();

    expect(response.body.stack)
        .toBeUndefined();

    expect(response.body.error)
        .toBeUndefined();

    expect(response.body.database)
        .toBeUndefined();

    expect(response.body.version)
        .toBeUndefined();

    expect(
        JSON.stringify(response.body),
    ).not.toContain(PRIVATE_ERROR);
}

function createGate() {
    let release: () => void = () => {
        throw new Error(
            "Gate not initialized",
        );
    };

    const promise = new Promise<void>(
        resolve => {
            release = resolve;
        },
    );

    return {
        promise,
        release,
    };
}

async function waitWithTimeout(
    promise: Promise<void>,
    timeoutMs: number,
): Promise<void> {
    let timer:
        ReturnType<typeof setTimeout> |
        undefined;

    try {
        await Promise.race([
            promise,

            new Promise<never>(
                (_resolve, reject) => {
                    timer = setTimeout(
                        () => reject(
                            new Error(
                                "Fixture gate timeout",
                            ),
                        ),
                        timeoutMs,
                    );
                },
            ),
        ]);
    } finally {
        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}

function nextTurn(): Promise<void> {
    return new Promise(resolve => {
        setImmediate(resolve);
    });
}

describe("Health readiness and information disclosure", () => {
    const runtime =
        useRealTestApplication();

    async function expectNoRateLimitCounters():
        Promise<void> {
        const source =
            runtime.getDataSource();

        const rows =
            await source.query(
                [
                    "SELECT COUNT(*) AS total",
                    "FROM rate_limit_counters",
                ].join(" "),
            );

        expect(
            Number(rows[0]?.total),
        ).toBe(0);
    }

    it("reports application liveness without querying the database", async () => {
        const source =
            runtime.getDataSource();

        const client =
            runtime.createClient();

        const spy = vi.spyOn(
            source,
            "query",
        ).mockRejectedValue(
            new Error(PRIVATE_ERROR),
        );

        try {
            const response =
                await client.get(
                    "/health",
                    {
                        origin: false,
                    },
                );

            expectMinimalResponse(
                response,
                200,
                "ok",
            );

            expect(spy)
                .not.toHaveBeenCalled();
        } finally {
            spy.mockRestore();
        }

        await expectNoRateLimitCounters();
    });

    it("reports readiness using a real database SELECT 1 probe", async () => {
        const source =
            runtime.getDataSource();

        const client =
            runtime.createClient();

        const spy = vi.spyOn(
            source,
            "query",
        );

        try {
            const response =
                await client.get(
                    "/ready",
                    {
                        origin: false,
                    },
                );

            expectMinimalResponse(
                response,
                200,
                "ready",
            );

            expect(spy)
                .toHaveBeenCalledTimes(1);

            expect(spy)
                .toHaveBeenCalledWith(
                    "SELECT 1",
                );
        } finally {
            spy.mockRestore();
        }

        await expectNoRateLimitCounters();
    });

    it("returns not ready when the database is not initialized while health remains available", async () => {
        const source =
            runtime.getDataSource();

        const client =
            runtime.createClient();

        const descriptor =
            Object.getOwnPropertyDescriptor(
                source,
                "isInitialized",
            );

        if (
            !descriptor ||
            !("value" in descriptor) ||
            descriptor.value !== true ||
            !descriptor.configurable
        ) {
            throw new Error(
                "Unexpected DataSource initialization property",
            );
        }

        const spy = vi.spyOn(
            source,
            "query",
        );

        try {
            // Simulate the readiness condition only.
            // The actual connection pool stays open.
            Object.defineProperty(
                source,
                "isInitialized",
                {
                    ...descriptor,
                    value: false,
                },
            );

            const readiness =
                await client.get(
                    "/ready",
                );

            expectMinimalResponse(
                readiness,
                503,
                "not_ready",
            );

            const health =
                await client.get(
                    "/health",
                );

            expectMinimalResponse(
                health,
                200,
                "ok",
            );

            expect(spy)
                .not.toHaveBeenCalled();
        } finally {
            try {
                Object.defineProperty(
                    source,
                    "isInitialized",
                    descriptor,
                );
            } finally {
                spy.mockRestore();
            }
        }

        expect(source.isInitialized)
            .toBe(true);

        expectMinimalResponse(
            await client.get(
                "/ready",
            ),
            200,
            "ready",
        );

        await expectNoRateLimitCounters();
    });

    it("returns minimal not-ready information on a database probe failure and recovers immediately", async () => {
        const source =
            runtime.getDataSource();

        const client =
            runtime.createClient();

        const spy = vi.spyOn(
            source,
            "query",
        ).mockRejectedValueOnce(
            new Error(PRIVATE_ERROR),
        );

        try {
            const failed =
                await client.get(
                    "/ready",
                );

            expectMinimalResponse(
                failed,
                503,
                "not_ready",
            );

            expect(spy)
                .toHaveBeenCalledTimes(1);

            expect(spy)
                .toHaveBeenCalledWith(
                    "SELECT 1",
                );
        } finally {
            spy.mockRestore();
        }

        expectMinimalResponse(
            await client.get(
                "/ready",
            ),
            200,
            "ready",
        );

        await expectNoRateLimitCounters();
    });

    it("coalesces six overlapping readiness requests into one database probe", async () => {
        const source =
            runtime.getDataSource();

        const healthModule = loadCompiled(
            "./dist/routes/health.routes.js",
        ) as typeof import(
            "../../../src/routes/health.routes"
        );

        const requestIdModule = loadCompiled(
            "./dist/middlewares/request-id.middleware.js",
        ) as typeof import(
            "../../../src/middlewares/request-id.middleware"
        );

        const allArrived =
            createGate();

        const releaseQuery =
            createGate();

        let arrivals = 0;

        const app = express();

        app.disable(
            "x-powered-by",
        );

        app.use(
            requestIdModule.requestIdMiddleware,
        );

        app.use(
            (req, _res, next) => {
                if (req.path === "/ready") {
                    arrivals++;

                    if (arrivals === 6) {
                        allArrived.release();
                    }
                }

                next();
            },
        );

        app.use(
            healthModule.default,
        );

        const client =
            createHttpTestClient(app);

        const originalQuery =
            source.query.bind(source);

        const spy = vi.spyOn(
            source,
            "query",
        ).mockImplementation(
            async (
                query: string,
                ...args: unknown[]
            ) => {
                if (query === "SELECT 1") {
                    await releaseQuery.promise;
                }

                return Reflect.apply(
                    originalQuery,
                    source,
                    [query, ...args],
                );
            },
        );

        const pending = Promise.allSettled(
            Array.from(
                { length: 6 },
                () => client.get(
                    "/ready",
                ),
            ),
        );

        try {
            await waitWithTimeout(
                allArrived.promise,
                1000,
            );

            expect(arrivals)
                .toBe(6);

            expect(spy)
                .toHaveBeenCalledTimes(1);

            releaseQuery.release();

            const results =
                await pending;

            const ids: string[] = [];

            for (const result of results) {
                if (
                    result.status ===
                        "rejected"
                ) {
                    throw result.reason;
                }

                expectMinimalResponse(
                    result.value,
                    200,
                    "ready",
                );

                const requestId: unknown =
                    result.value.headers[
                        "x-request-id"
                    ];

                if (typeof requestId !== "string") {
                    throw new Error(
                        "Readiness response Request ID missing",
                    );
                }

                ids.push(requestId);
            }

            expect(new Set(ids).size)
                .toBe(6);

            expect(spy)
                .toHaveBeenCalledTimes(1);
        } finally {
            releaseQuery.release();

            await pending;

            spy.mockRestore();
        }

        await expectNoRateLimitCounters();
    }, 10000);

    it("times out a slow readiness probe after two seconds and recovers after it settles", async () => {
        const source =
            runtime.getDataSource();

        const client =
            runtime.createClient();

        const deferred =
            createGate();

        const spy = vi.spyOn(
            source,
            "query",
        ).mockImplementationOnce(
            async () => {
                await deferred.promise;

                return [{ probe: 1 }];
            },
        );

        try {
            const started =
                Date.now();

            const response =
                await client.get(
                    "/ready",
                );

            const elapsed =
                Date.now() - started;

            expectMinimalResponse(
                response,
                503,
                "not_ready",
            );

            expect(elapsed)
                .toBeGreaterThanOrEqual(
                    1900,
                );

            expect(spy)
                .toHaveBeenCalledTimes(1);

            expectMinimalResponse(
                await client.get(
                    "/health",
                ),
                200,
                "ok",
            );

            expect(spy)
                .toHaveBeenCalledTimes(1);
        } finally {
            deferred.release();

            await nextTurn();

            spy.mockRestore();
        }

        const recovered =
            await client.get(
                "/ready",
            );

        expectMinimalResponse(
            recovered,
            200,
            "ready",
        );

        await expectNoRateLimitCounters();
    }, 10000);
});