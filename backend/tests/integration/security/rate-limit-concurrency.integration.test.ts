import path from "node:path";
import { createRequire } from "node:module";

import express from "express";

import {
    DataSource,
    type QueryRunner,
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
    createHttpTestClient,
} from "../../helpers/http-client.helper";

import {
    createIpRateLimitKey,
    createUserRateLimitKey,
} from "../../../src/utils/rate-limit-key.util";

import {
    parseRateLimitConfig,
    type RateLimitScope,
} from "../../../src/config/rate-limit.config";

import type {
    RateLimitResult,
} from "../../../src/services/rate-limit.service";

const loadCompiled = createRequire(
    path.resolve("package.json"),
);

const TEST_WINDOW = 86400;

function loadService() {
    return loadCompiled(
        "./dist/services/rate-limit.service.js",
    ) as typeof import(
        "../../../src/services/rate-limit.service"
    );
}

function policy(maxRequests: number) {
    return {
        maxRequests,
        windowSeconds: TEST_WINDOW,
    };
}

function createBarrier(expected: number) {
    let arrivals = 0;

    let release: () => void = () => {
        throw new Error(
            "Barrier not initialized",
        );
    };

    const gate = new Promise<void>(
        resolve => {
            release = resolve;
        },
    );

    return {
        async wait(): Promise<void> {
            arrivals++;

            if (arrivals === expected) {
                release();
            }

            let timer:
                ReturnType<typeof setTimeout> |
                undefined;

            try {
                await Promise.race([
                    gate,

                    new Promise<never>(
                        (_resolve, reject) => {
                            timer = setTimeout(
                                () => reject(
                                    new Error(
                                        "SQL overlap barrier timeout",
                                    ),
                                ),
                                8000,
                            );
                        },
                    ),
                ]);
            } finally {
                if (timer !== undefined) {
                    clearTimeout(timer);
                }
            }
        },

        arrivals() {
            return arrivals;
        },
    };
}

async function withGeneralLimit(
    max: number,
    callback: () => Promise<void>,
): Promise<void> {
    for (const scope of [
        "PUBLIC",
        "AUTHENTICATED",
    ]) {
        vi.stubEnv(
            `RATE_LIMIT_${scope}_MAX`,
            String(max),
        );

        vi.stubEnv(
            `RATE_LIMIT_${scope}_WINDOW_SECONDS`,
            String(TEST_WINDOW),
        );
    }

    try {
        await callback();
    } finally {
        vi.unstubAllEnvs();
    }
}

function expectHttpQuotaResults(
    responses: HttpResponse[],
    expectedAllowed: number,
): void {
    const allowed = responses.filter(
        response => response.status === 200,
    );

    const denied = responses.filter(
        response => response.status === 429,
    );

    expect(allowed)
        .toHaveLength(expectedAllowed);

    expect(denied).toHaveLength(
        responses.length - expectedAllowed,
    );

    for (const response of denied) {
        expect(response.body.success)
            .toBe(false);

        expect(response.body.code)
            .toBe("RATE_LIMIT_EXCEEDED");

        expect(response.body.requestId)
            .toBe(response.headers["x-request-id"]);

        expect(
            Number(response.headers["retry-after"]),
        ).toBeGreaterThan(0);

        expect(response.headers["cache-control"])
            .toBe("no-store");
    }

    for (const response of allowed) {
        expect(response.headers["retry-after"])
            .toBeUndefined();
    }

    const requestIds = responses.map(
        response =>
            response.headers["x-request-id"],
    );

    for (const id of requestIds) {
        expect(id).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
    }

    expect(new Set(requestIds).size)
        .toBe(responses.length);
}

function expectServiceQuotaResults(
    results: RateLimitResult[],
    max: number,
): void {
    const allowed = results.filter(
        result => result.allowed,
    );

    const denied = results.filter(
        result => !result.allowed,
    );

    expect(allowed).toHaveLength(max);

    expect(denied).toHaveLength(
        results.length - max,
    );

    expect(
        allowed
            .map(result => result.count)
            .sort((a, b) => a - b),
    ).toEqual(
        Array.from(
            { length: max },
            (_value, index) => index + 1,
        ),
    );

    for (const result of results) {
        expect(result.limit).toBe(max);

        expect(result.remaining).toBe(
            Math.max(
                0,
                max - result.count,
            ),
        );

        expect(
            result.resetAt - result.windowStart,
        ).toBe(TEST_WINDOW);

        if (!result.allowed) {
            expect(result.count)
                .toBe(max + 1);

            expect(result.retryAfterSeconds)
                .toBeGreaterThan(0);
        } else {
            expect(result.retryAfterSeconds)
                .toBe(0);
        }
    }

    expect(
        new Set(
            results.map(
                result => result.windowStart,
            ),
        ).size,
    ).toBe(1);
}

async function getConnectionId(
    runner: QueryRunner,
): Promise<number> {
    const rows = await runner.query(
        "SELECT CONNECTION_ID() AS connectionId",
    );

    const id = Number(
        rows[0]?.connectionId,
    );

    expect(Number.isSafeInteger(id))
        .toBe(true);

    expect(id).toBeGreaterThan(0);

    return id;
}

describe("Rate limit concurrency and shared database integration", () => {
    const runtime = useRealTestApplication();

    async function readCounters() {
        const rows =
            await runtime.getDataSource().query(
                [
                    "SELECT scope,",
                    "subject_hash AS subjectHash,",
                    "request_count AS requestCount",
                    "FROM rate_limit_counters",
                    "WHERE scope IN (?, ?)",
                    "ORDER BY scope, subject_hash",
                ].join(" "),
                [
                    "PUBLIC",
                    "AUTHENTICATED",
                ],
            ) as {
                scope: RateLimitScope;
                subjectHash: string;
                requestCount: number | string;
            }[];

        return rows.map(row => ({
            scope: row.scope,
            subjectHash: row.subjectHash,
            requestCount:
                Number(row.requestCount),
        }));
    }

    it("allows exactly three of twelve parallel public API requests", async () => {
        await withGeneralLimit(
            3,
            async () => {
                const client =
                    runtime.createClient();

                const responses =
                    await Promise.all(
                        Array.from(
                            { length: 12 },
                            (_value, index) =>
                                client.get(
                                    "/api/posts",
                                    {
                                        headers: {
                                            "X-Forwarded-For":
                                                `192.0.2.${index + 1}`,
                                        },
                                    },
                                ),
                        ),
                    );

                expectHttpQuotaResults(
                    responses,
                    3,
                );

                const rows =
                    await readCounters();

                expect(rows)
                    .toHaveLength(1);

                expect(rows[0])
                    .toMatchObject({
                        scope: "PUBLIC",
                        requestCount: 4,
                    });
            },
        );
    }, 30000);

    it("allows exactly three of eight concurrent authenticated requests", async () => {
        await withGeneralLimit(
            3,
            async () => {
                const client =
                    runtime.createClient();

                const payload = {
                    email:
                        "st806-user@example.com",

                    password:
                        "FixturePassword!123",

                    nickname:
                        "concurrency-fixture",
                };

                const signup =
                    await client.post(
                        "/api/auth/signup",
                        {
                            body: payload,
                        },
                    );

                expect([200, 201])
                    .toContain(signup.status);

                const login =
                    await client.post(
                        "/api/auth/login",
                        {
                            body: {
                                email: payload.email,
                                password:
                                    payload.password,
                            },
                        },
                    );

                expect(login.status)
                    .toBe(200);

                const token: unknown =
                    login.body.accessToken ??
                    login.body.data?.accessToken;

                if (
                    typeof token !== "string" ||
                    token.length === 0
                ) {
                    throw new Error(
                        "Missing fixture access token",
                    );
                }

                const responses =
                    await Promise.all(
                        Array.from(
                            { length: 8 },
                            (_value, index) =>
                                client.get(
                                    index % 2 === 0
                                        ? "/api/posts"
                                        : "/api/mypage",
                                    {
                                        accessToken:
                                            token,
                                    },
                                ),
                        ),
                    );

                expectHttpQuotaResults(
                    responses,
                    3,
                );

                const rows =
                    await readCounters();

                expect(rows)
                    .toHaveLength(1);

                expect(rows[0])
                    .toMatchObject({
                        scope: "AUTHENTICATED",
                        requestCount: 4,
                    });
            },
        );
    }, 30000);

    it("atomically serializes counter increments across four independent SQL connections", async () => {
        const source =
            runtime.getDataSource();

        const { consumeRateLimit } =
            loadService();

        const runners = Array.from(
            { length: 4 },
            () => source.createQueryRunner(),
        );

        const barrier =
            createBarrier(runners.length);

        const hash =
            createIpRateLimitKey(
                "192.0.2.80",
            );

        const restorers: (() => void)[] = [];

        try {
            await Promise.all(
                runners.map(
                    runner => runner.connect(),
                ),
            );

            const connectionIds =
                await Promise.all(
                    runners.map(
                        getConnectionId,
                    ),
                );

            expect(
                new Set(connectionIds).size,
            ).toBe(4);

            for (const runner of runners) {
                const originalQuery =
                    runner.query.bind(runner);

                const spy = vi.spyOn(
                    runner,
                    "query",
                ).mockImplementation(
                    async (
                        query: string,
                        ...args: unknown[]
                    ) => {
                        if (
                            query.includes(
                                "SELECT FLOOR(UNIX_TIMESTAMP())",
                            )
                        ) {
                            await barrier.wait();
                        }

                        return Reflect.apply(
                            originalQuery,
                            runner,
                            [query, ...args],
                        );
                    },
                );

                restorers.push(
                    () => spy.mockRestore(),
                );
            }

            const settled =
                await Promise.allSettled(
                    runners.map(runner =>
                        consumeRateLimit(
                            runner.manager,
                            "PUBLIC",
                            hash,
                            policy(2),
                        ),
                    ),
                );

            const results =
                settled.map(result => {
                    if (
                        result.status ===
                            "rejected"
                    ) {
                        throw result.reason;
                    }

                    return result.value;
                });

            expect(barrier.arrivals())
                .toBe(4);

            expectServiceQuotaResults(
                results,
                2,
            );

            expect(
                await readCounters(),
            ).toEqual([
                {
                    scope: "PUBLIC",
                    subjectHash: hash,
                    requestCount: 3,
                },
            ]);
        } finally {
            for (const restore of restorers) {
                restore();
            }

            await Promise.all(
                runners.map(async runner => {
                    try {
                        if (
                            runner.isTransactionActive
                        ) {
                            await runner.rollbackTransaction();
                        }
                    } finally {
                        if (!runner.isReleased) {
                            await runner.release();
                        }
                    }
                }),
            );
        }
    }, 30000);

    it("enforces a shared quota across two Express instances using independent database pools", async () => {
        const source =
            runtime.getDataSource();

        const options =
            source.options;

        if (
            options.type !== "mysql" ||
            options.database !==
                "hobbystamp_test"
        ) {
            throw new Error(
                "Dedicated MySQL test database required",
            );
        }

        const createIndependentSource =
            () => new DataSource({
                ...options,
                entities: [],
                subscribers: [],
                migrations: [],
                logging: false,
                synchronize: false,
                dropSchema: false,
                migrationsRun: false,
            });

        const firstSource =
            createIndependentSource();

        const secondSource =
            createIndependentSource();

        const { consumeRateLimit } =
            loadService();

        const middlewareModule = loadCompiled(
            "./dist/middlewares/rate-limit.middleware.js",
        ) as typeof import(
            "../../../src/middlewares/rate-limit.middleware"
        );

        const requestIdModule = loadCompiled(
            "./dist/middlewares/request-id.middleware.js",
        ) as typeof import(
            "../../../src/middlewares/request-id.middleware"
        );

        const errorModule = loadCompiled(
            "./dist/middlewares/error.middleware.js",
        ) as typeof import(
            "../../../src/middlewares/error.middleware"
        );

        const config =
            parseRateLimitConfig({
                RATE_LIMIT_PUBLIC_MAX: "3",
                RATE_LIMIT_PUBLIC_WINDOW_SECONDS:
                    String(TEST_WINDOW),
            });

        function createInstance(
            db: DataSource,
        ) {
            const app = express();

            app.set(
                "trust proxy",
                false,
            );

            app.use(
                requestIdModule.requestIdMiddleware,
            );

            app.use(
                middlewareModule.createIpRateLimitMiddleware(
                    "PUBLIC",
                    {
                        consume: (
                            _manager,
                            scope,
                            subjectHash,
                            selectedPolicy,
                        ) =>
                            consumeRateLimit(
                                db.manager,
                                scope,
                                subjectHash,
                                selectedPolicy,
                            ),

                        getConfig: () => config,
                    },
                ),
            );

            app.get(
                "/fixture/shared-limit",
                (_req, res) => {
                    res.status(200).json({
                        success: true,
                    });
                },
            );

            app.use(
                errorModule.errorHandler,
            );

            return createHttpTestClient(app);
        }

        try {
            await firstSource.initialize();
            await secondSource.initialize();

            expect(firstSource)
                .not.toBe(secondSource);

            expect(firstSource.manager)
                .not.toBe(secondSource.manager);

            const firstConnection =
                await firstSource.query(
                    "SELECT CONNECTION_ID() AS connectionId",
                );

            const secondConnection =
                await secondSource.query(
                    "SELECT CONNECTION_ID() AS connectionId",
                );

            expect(
                Number(
                    firstConnection[0]?.connectionId,
                ),
            ).not.toBe(
                Number(
                    secondConnection[0]?.connectionId,
                ),
            );

            const firstClient =
                createInstance(firstSource);

            const secondClient =
                createInstance(secondSource);

            const responses =
                await Promise.all(
                    Array.from(
                        { length: 8 },
                        (_value, index) =>
                            (
                                index % 2 === 0
                                    ? firstClient
                                    : secondClient
                            ).get(
                                "/fixture/shared-limit",
                            ),
                    ),
                );

            expectHttpQuotaResults(
                responses,
                3,
            );

            const rows =
                await readCounters();

            expect(rows)
                .toHaveLength(1);

            expect(rows[0])
                .toMatchObject({
                    scope: "PUBLIC",
                    requestCount: 4,
                });

            const firstBlocked =
                await firstClient.get(
                    "/fixture/shared-limit",
                );

            const secondBlocked =
                await secondClient.get(
                    "/fixture/shared-limit",
                );

            expectHttpQuotaResults(
                [
                    firstBlocked,
                    secondBlocked,
                ],
                0,
            );

            expect(
                await readCounters(),
            ).toEqual(rows);
        } finally {
            try {
                if (firstSource.isInitialized) {
                    await firstSource.destroy();
                }
            } finally {
                if (secondSource.isInitialized) {
                    await secondSource.destroy();
                }
            }
        }
    }, 30000);

    it("keeps independent scopes and subjects isolated during parallel transactions", async () => {
        const source =
            runtime.getDataSource();

        const { consumeRateLimit } =
            loadService();

        const subjects: {
            scope: RateLimitScope;
            hash: string;
        }[] = [
            {
                scope: "PUBLIC",
                hash:
                    createIpRateLimitKey(
                        "192.0.2.90",
                    ),
            },
            {
                scope: "PUBLIC",
                hash:
                    createIpRateLimitKey(
                        "192.0.2.91",
                    ),
            },
            {
                scope: "AUTHENTICATED",
                hash:
                    createUserRateLimitKey(
                        806,
                    ),
            },
        ];

        const groups =
            await Promise.all(
                subjects.map(subject =>
                    Promise.all(
                        Array.from(
                            { length: 4 },
                            () => consumeRateLimit(
                                source.manager,
                                subject.scope,
                                subject.hash,
                                policy(2),
                            ),
                        ),
                    ),
                ),
            );

        expect(groups)
            .toHaveLength(3);

        for (const group of groups) {
            expectServiceQuotaResults(
                group,
                2,
            );
        }

        const rows =
            await readCounters();

        expect(rows)
            .toHaveLength(3);

        for (const subject of subjects) {
            const matches =
                rows.filter(row =>
                    row.scope === subject.scope &&
                    row.subjectHash === subject.hash,
                );

            expect(matches).toHaveLength(1);

            expect(matches[0])
                .toMatchObject({
                    requestCount: 3,
                });
        }
    }, 30000);
});