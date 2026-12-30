import path from "node:path";
import { createRequire } from "node:module";

import type {
    DataSource,
} from "typeorm";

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
    createIpRateLimitKey,
} from "../../../src/utils/rate-limit-key.util";

import {
    parseRateLimitConfig,
    type RateLimitScope,
} from "../../../src/config/rate-limit.config";

const loadCompiled = createRequire(
    path.resolve("package.json"),
);

const INJECTED_FAILURE =
    "fixture-private-database-failure-not-real";

function loadRateLimitService() {
    return loadCompiled(
        "./dist/services/rate-limit.service.js",
    ) as typeof import(
        "../../../src/services/rate-limit.service"
    );
}

function loadCleanupService() {
    return loadCompiled(
        "./dist/services/rate-limit-cleanup.service.js",
    ) as typeof import(
        "../../../src/services/rate-limit-cleanup.service"
    );
}

function assertSafeTestDatabase(
    source: DataSource,
): void {
    if (
        source.options.type !== "mysql" ||
        source.options.database !==
            "hobbystamp_test"
    ) {
        throw new Error(
            "Dedicated MySQL test database required",
        );
    }
}

function expectServiceUnavailable(
    response: HttpResponse,
): void {
    expect(response.status).toBe(503);

    expect(response.body.success)
        .toBe(false);

    expect(response.body.code)
        .toBe("SERVICE_UNAVAILABLE");

    expect(response.body.message)
        .toBe("서버 오류가 발생했습니다.");

    expect(response.body.requestId)
        .toBe(response.headers["x-request-id"]);

    expect(response.body.data)
        .toBeUndefined();

    expect(response.body.details)
        .toBeUndefined();

    expect(response.headers["cache-control"])
        .toBe("no-store");

    expect(response.headers["retry-after"])
        .toBeUndefined();

    expect(JSON.stringify(response.body))
        .not.toContain(INJECTED_FAILURE);
}

async function readDatabaseClock(
    source: DataSource,
): Promise<number> {
    const rows = await source.query(
        "SELECT FLOOR(UNIX_TIMESTAMP()) AS nowSeconds",
    );

    const now = Number(
        rows[0]?.nowSeconds,
    );

    expect(Number.isSafeInteger(now))
        .toBe(true);

    expect(now).toBeGreaterThan(0);

    return now;
}

async function seedCounter(
    source: DataSource,
    scope: RateLimitScope,
    hash: string,
    windowStart: number,
    count: number,
    expiresInSeconds: number,
): Promise<void> {
    assertSafeTestDatabase(source);

    await source.query(
        [
            "INSERT INTO rate_limit_counters",
            "(scope, subject_hash, window_start,",
            "request_count, expires_at)",
            "VALUES (?, ?, ?, ?,",
            "TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)))",
        ].join(" "),
        [
            scope,
            hash,
            windowStart,
            count,
            expiresInSeconds,
        ],
    );
}

async function withRateLimitConfig(
    callback: () => Promise<void>,
): Promise<void> {
    vi.stubEnv(
        "RATE_LIMIT_PUBLIC_MAX",
        "3",
    );

    vi.stubEnv(
        "RATE_LIMIT_LOGIN_MAX",
        "3",
    );

    vi.stubEnv(
        "RATE_LIMIT_PUBLIC_WINDOW_SECONDS",
        "86400",
    );

    vi.stubEnv(
        "RATE_LIMIT_LOGIN_WINDOW_SECONDS",
        "86400",
    );

    try {
        await callback();
    } finally {
        vi.unstubAllEnvs();
    }
}

describe("Rate limit expiration and database failure recovery", () => {
    const runtime = useRealTestApplication();

    async function readCounters() {
        const source =
            runtime.getDataSource();

        assertSafeTestDatabase(source);

        const rows = await source.query(
            [
                "SELECT scope,",
                "subject_hash AS subjectHash,",
                "window_start AS windowStart,",
                "request_count AS requestCount,",
                "(expires_at <= UTC_TIMESTAMP(3)) AS expired",
                "FROM rate_limit_counters",
                "ORDER BY scope, subject_hash, window_start",
            ].join(" "),
        ) as {
            scope: RateLimitScope;
            subjectHash: string;
            windowStart: number | string;
            requestCount: number | string;
            expired: number | string;
        }[];

        return rows.map(row => ({
            scope: row.scope,
            subjectHash: row.subjectHash,
            windowStart:
                Number(row.windowStart),
            requestCount:
                Number(row.requestCount),
            expired:
                Number(row.expired) === 1,
        }));
    }

    it("creates a fresh rate limit window after an exhausted previous window expires", async () => {
        const source =
            runtime.getDataSource();

        const { consumeRateLimit } =
            loadRateLimitService();

        const now =
            await readDatabaseClock(source);

        const currentWindow =
            Math.floor(now / 60) * 60;

        const previousWindow =
            currentWindow - 60;

        const hash =
            createIpRateLimitKey(
                "192.0.2.101",
            );

        await seedCounter(
            source,
            "PUBLIC",
            hash,
            previousWindow,
            3,
            -5,
        );

        const expired =
            await readCounters();

        expect(expired).toEqual([
            {
                scope: "PUBLIC",
                subjectHash: hash,
                windowStart: previousWindow,
                requestCount: 3,
                expired: true,
            },
        ]);

        const result =
            await consumeRateLimit(
                source.manager,
                "PUBLIC",
                hash,
                {
                    maxRequests: 2,
                    windowSeconds: 60,
                },
            );

        expect(result.allowed)
            .toBe(true);

        expect(result.count)
            .toBe(1);

        expect(result.remaining)
            .toBe(1);

        expect(result.windowStart)
            .toBeGreaterThan(previousWindow);

        expect(result.retryAfterSeconds)
            .toBe(0);

        const rows =
            await readCounters();

        expect(rows).toHaveLength(2);

        expect(rows[0])
            .toEqual(expired[0]);

        expect(rows[1])
            .toMatchObject({
                scope: "PUBLIC",
                subjectHash: hash,
                windowStart:
                    result.windowStart,
                requestCount: 1,
            });
    });

    it("cleans expired counters oldest first within the batch limit and preserves active counters", async () => {
        const source =
            runtime.getDataSource();

        const {
            cleanupExpiredRateLimits,
        } = loadCleanupService();

        const now =
            await readDatabaseClock(source);

        const hash =
            createIpRateLimitKey(
                "192.0.2.102",
            );

        const fixtures = [
            {
                windowStart: now - 400,
                expiresInSeconds: -300,
                count: 3,
            },
            {
                windowStart: now - 300,
                expiresInSeconds: -200,
                count: 2,
            },
            {
                windowStart: now - 200,
                expiresInSeconds: -100,
                count: 1,
            },
            {
                windowStart: now,
                expiresInSeconds: 600,
                count: 1,
            },
        ];

        for (const fixture of fixtures) {
            await seedCounter(
                source,
                "PUBLIC",
                hash,
                fixture.windowStart,
                fixture.count,
                fixture.expiresInSeconds,
            );
        }

        expect(
            await readCounters(),
        ).toHaveLength(4);

        const firstDeleted =
            await cleanupExpiredRateLimits(
                source.manager,
                2,
            );

        expect(firstDeleted)
            .toBe(2);

        const remaining =
            await readCounters();

        expect(
            remaining.map(
                row => row.windowStart,
            ),
        ).toEqual([
            now - 200,
            now,
        ]);

        expect(
            await cleanupExpiredRateLimits(
                source.manager,
                2,
            ),
        ).toBe(1);

        expect(await readCounters())
            .toEqual([
                {
                    scope: "PUBLIC",
                    subjectHash: hash,
                    windowStart: now,
                    requestCount: 1,
                    expired: false,
                },
            ]);

        expect(
            await cleanupExpiredRateLimits(
                source.manager,
                2,
            ),
        ).toBe(0);
    });

    it("coalesces overlapping cleanup requests and stops the cleanup scheduler safely", async () => {
        const source =
            runtime.getDataSource();

        const {
            startRateLimitCleanup,
        } = loadCleanupService();

        const now =
            await readDatabaseClock(source);

        await seedCounter(
            source,
            "PUBLIC",
            createIpRateLimitKey(
                "192.0.2.103",
            ),
            now - 120,
            2,
            -60,
        );

        const config =
            parseRateLimitConfig({
                RATE_LIMIT_CLEANUP_INTERVAL_MS:
                    "60000",

                RATE_LIMIT_CLEANUP_BATCH_SIZE:
                    "100",
            });

        const scheduler =
            startRateLimitCleanup(
                source.manager,
                config,
            );

        try {
            const first =
                scheduler.runOnce();

            const second =
                scheduler.runOnce();

            expect(first).toBe(second);

            expect(
                await Promise.all([
                    first,
                    second,
                ]),
            ).toEqual([1, 1]);

            expect(await readCounters())
                .toHaveLength(0);

            await scheduler.stop();

            expect(
                await scheduler.runOnce(),
            ).toBe(0);
        } finally {
            await scheduler.stop();
        }
    });

    it("fails closed when the public rate limit transaction cannot start and recovers afterward", async () => {
        await withRateLimitConfig(async () => {
            const source =
                runtime.getDataSource();

            const client =
                runtime.createClient();

            const first =
                await client.get(
                    "/api/posts",
                );

            expect(first.status)
                .toBe(200);

            const previous =
                await readCounters();

            expect(previous)
                .toHaveLength(1);

            expect(previous[0])
                .toMatchObject({
                    scope: "PUBLIC",
                    requestCount: 1,
                });

            const spy = vi.spyOn(
                source.manager,
                "transaction",
            ).mockRejectedValueOnce(
                new Error(INJECTED_FAILURE),
            );

            try {
                const failure =
                    await client.get(
                        "/api/posts",
                    );

                expectServiceUnavailable(
                    failure,
                );

                expect(spy)
                    .toHaveBeenCalledTimes(1);
            } finally {
                spy.mockRestore();
            }

            expect(await readCounters())
                .toEqual(previous);

            const recovered =
                await client.get(
                    "/api/posts",
                );

            expect(recovered.status)
                .toBe(200);

            const counters =
                await readCounters();

            expect(counters)
                .toHaveLength(1);

            expect(counters[0])
                .toMatchObject({
                    scope: "PUBLIC",
                    requestCount: 2,
                });
        });
    });

    it("fails closed when the dedicated login rate limiter is unavailable and restores normal request handling", async () => {
        await withRateLimitConfig(async () => {
            const source =
                runtime.getDataSource();

            const client =
                runtime.createClient();

            const first =
                await client.post(
                    "/api/auth/login",
                    {
                        body: {
                            unexpected: true,
                        },
                    },
                );

            expect(first.status)
                .toBe(400);

            expect(first.body.code)
                .toBe("VALIDATION_ERROR");

            const previous =
                await readCounters();

            expect(previous)
                .toHaveLength(1);

            expect(previous[0])
                .toMatchObject({
                    scope: "LOGIN",
                    requestCount: 1,
                });

            const spy = vi.spyOn(
                source.manager,
                "transaction",
            ).mockRejectedValueOnce(
                new Error(INJECTED_FAILURE),
            );

            try {
                const failure =
                    await client.post(
                        "/api/auth/login",
                        {
                            body: {
                                unexpected: true,
                            },
                        },
                    );

                expectServiceUnavailable(
                    failure,
                );

                expect(failure.headers["set-cookie"])
                    .toBeUndefined();

                expect(spy)
                    .toHaveBeenCalledTimes(1);
            } finally {
                spy.mockRestore();
            }

            expect(await readCounters())
                .toEqual(previous);

            const recovered =
                await client.post(
                    "/api/auth/login",
                    {
                        body: {
                            unexpected: true,
                        },
                    },
                );

            expect(recovered.status)
                .toBe(400);

            expect(recovered.body.code)
                .toBe("VALIDATION_ERROR");

            const counters =
                await readCounters();

            expect(counters)
                .toHaveLength(1);

            expect(counters[0])
                .toMatchObject({
                    scope: "LOGIN",
                    requestCount: 2,
                });
        });
    });

    it("rolls back a real counter increment when the subsequent transactional read fails", async () => {
        const source =
            runtime.getDataSource();

        const { consumeRateLimit } =
            loadRateLimitService();

        const hash =
            createIpRateLimitKey(
                "192.0.2.104",
            );

        const policy = {
            maxRequests: 3,
            windowSeconds: 86400,
        };

        const first =
            await consumeRateLimit(
                source.manager,
                "PUBLIC",
                hash,
                policy,
            );

        expect(first.count)
            .toBe(1);

        const before =
            await readCounters();

        const runner =
            source.createQueryRunner();

        const originalQuery =
            runner.query.bind(runner);

        let incrementExecuted = false;
        let failureInjected = false;
        let rollbackExecuted = false;

        const spy = vi.spyOn(
            runner,
            "query",
        ).mockImplementation(
            async (
                sql: string,
                ...args: unknown[]
            ) => {
                if (
                    sql.includes(
                        "SELECT request_count AS requestCount",
                    )
                ) {
                    if (!incrementExecuted) {
                        throw new Error(
                            "Counter increment did not execute",
                        );
                    }

                    failureInjected = true;

                    throw new Error(
                        INJECTED_FAILURE,
                    );
                }

                const result =
                    await Reflect.apply(
                        originalQuery,
                        runner,
                        [sql, ...args],
                    );

                if (
                    sql.includes(
                        "INSERT INTO rate_limit_counters",
                    )
                ) {
                    incrementExecuted = true;
                }

                if (
                    sql.trim().toUpperCase() ===
                        "ROLLBACK"
                ) {
                    rollbackExecuted = true;
                }

                return result;
            },
        );

        try {
            await runner.connect();

            await expect(
                consumeRateLimit(
                    runner.manager,
                    "PUBLIC",
                    hash,
                    policy,
                ),
            ).rejects.toThrow(
                INJECTED_FAILURE,
            );

            expect(incrementExecuted)
                .toBe(true);

            expect(failureInjected)
                .toBe(true);

            expect(rollbackExecuted)
                .toBe(true);

            expect(
                runner.isTransactionActive,
            ).toBe(false);
        } finally {
            spy.mockRestore();

            try {
                if (runner.isTransactionActive) {
                    await runner.rollbackTransaction();
                }
            } finally {
                if (!runner.isReleased) {
                    await runner.release();
                }
            }
        }

        expect(await readCounters())
            .toEqual(before);

        const retried =
            await consumeRateLimit(
                source.manager,
                "PUBLIC",
                hash,
                policy,
            );

        expect(retried.allowed)
            .toBe(true);

        expect(retried.count)
            .toBe(2);

        expect(
            (await readCounters())[0],
        ).toMatchObject({
            scope: "PUBLIC",
            subjectHash: hash,
            requestCount: 2,
        });
    });
});