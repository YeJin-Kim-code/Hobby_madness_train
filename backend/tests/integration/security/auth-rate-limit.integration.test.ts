import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import type {
    Response as HttpResponse,
} from "supertest";

import {
    useRealTestApplication,
} from "../../helpers/real-app.helper";

const TEST_LIMIT = 2;
const TEST_WINDOW_SECONDS = 86400;

const PASSWORD =
    "FixturePassword!123";

type Scope =
    | "LOGIN"
    | "SIGNUP"
    | "REFRESH"
    | "PUBLIC"
    | "AUTHENTICATED";

function signupPayload(index: number) {
    return {
        email:
            `st804-fixture-${index}@example.com`,

        password: PASSWORD,

        nickname:
            `rate-limit-${index}`,
    };
}

async function withRateLimitConfig(
    callback: () => Promise<void>,
): Promise<void> {
    for (const scope of [
        "LOGIN",
        "SIGNUP",
        "REFRESH",
        "PUBLIC",
        "AUTHENTICATED",
    ]) {
        vi.stubEnv(
            `RATE_LIMIT_${scope}_MAX`,
            String(TEST_LIMIT),
        );

        vi.stubEnv(
            `RATE_LIMIT_${scope}_WINDOW_SECONDS`,
            String(TEST_WINDOW_SECONDS),
        );
    }

    try {
        await callback();
    } finally {
        vi.unstubAllEnvs();
    }
}

function expectRateLimited(
    response: HttpResponse,
): void {
    expect(response.status).toBe(429);

    expect(response.body.success)
        .toBe(false);

    expect(response.body.code)
        .toBe("RATE_LIMIT_EXCEEDED");

    expect(response.body.message).toBe(
        "Too many requests. Please try again later.",
    );

    expect(response.body.data)
        .toBeUndefined();

    expect(response.body.requestId)
        .toBe(response.headers["x-request-id"]);

    expect(response.headers["cache-control"])
        .toBe("no-store");

    const retryAfter = Number(
        response.headers["retry-after"],
    );

    expect(Number.isSafeInteger(retryAfter))
        .toBe(true);

    expect(retryAfter)
        .toBeGreaterThanOrEqual(1);

    expect(retryAfter)
        .toBeLessThanOrEqual(
            TEST_WINDOW_SECONDS,
        );
}

function expectValidationError(
    response: HttpResponse,
): void {
    expect(response.status).toBe(400);

    expect(response.body.success)
        .toBe(false);

    expect(response.body.code)
        .toBe("VALIDATION_ERROR");

    expect(response.headers["retry-after"])
        .toBeUndefined();

    expect(response.headers["cache-control"])
        .toBe("no-store");
}

describe("Authentication API rate limit integration", () => {
    const runtime = useRealTestApplication();

    async function readCounters() {
        const source =
            runtime.getDataSource();

        const rows = await source.query(
            [
                "SELECT scope,",
                "subject_hash AS subjectHash,",
                "request_count AS requestCount",
                "FROM rate_limit_counters",
                "ORDER BY scope",
            ].join(" "),
        ) as {
            scope: Scope;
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

    async function expectCounters(
        expected: Partial<Record<Scope, number>>,
    ): Promise<void> {
        const rows = await readCounters();

        expect(rows)
            .toHaveLength(
                Object.keys(expected).length,
            );

        expect(
            Object.fromEntries(
                rows.map(row => [
                    row.scope,
                    row.requestCount,
                ]),
            ),
        ).toEqual(expected);

        for (const row of rows) {
            expect(row.subjectHash)
                .toMatch(/^[a-f0-9]{64}$/);
        }

        if (rows.length > 0) {
            expect(
                new Set(
                    rows.map(
                        row => row.subjectHash,
                    ),
                ).size,
            ).toBe(1);
        }
    }

    async function countUsers():
        Promise<number> {
        const rows =
            await runtime.getDataSource().query(
                "SELECT COUNT(*) AS total FROM users",
            ) as {
                total: number | string;
            }[];

        const row = rows[0];

        if (row === undefined) {
            throw new Error(
                "User count unavailable",
            );
        }

        return Number(row.total);
    }

    it("counts successful and failed login attempts and blocks further attempts", async () => {
        await withRateLimitConfig(async () => {
            const client =
                runtime.createClient();

            const user = signupPayload(1);

            expect(
                [200, 201],
            ).toContain(
                (
                    await client.post(
                        "/api/auth/signup",
                        { body: user },
                    )
                ).status,
            );

            const first = await client.post(
                "/api/auth/login",
                {
                    body: {
                        email: user.email,
                        password: PASSWORD,
                    },
                },
            );

            expect(first.status).toBe(200);

            expect(first.headers["retry-after"])
                .toBeUndefined();

            const second = await client.post(
                "/api/auth/login",
                {
                    body: {
                        email: user.email,
                        password:
                            "IncorrectFixturePassword!",
                    },
                },
            );

            expect(second.status).toBe(401);

            await expectCounters({
                SIGNUP: 1,
                LOGIN: 2,
            });

            for (let index = 0; index < 2; index++) {
                const blocked =
                    await client.post(
                        "/api/auth/login",
                        {
                            body: {
                                email: user.email,
                                password: PASSWORD,
                            },
                        },
                    );

                expectRateLimited(blocked);

                expect(blocked.headers["set-cookie"])
                    .toBeUndefined();
            }

            await expectCounters({
                SIGNUP: 1,
                LOGIN: 3,
            });

            expect(await countUsers()).toBe(1);
        });
    });

    it("allows two signups and prevents additional user creation after the limit", async () => {
        await withRateLimitConfig(async () => {
            const client =
                runtime.createClient();

            expect(await countUsers()).toBe(0);

            for (const index of [1, 2]) {
                const response =
                    await client.post(
                        "/api/auth/signup",
                        {
                            body:
                                signupPayload(index),
                        },
                    );

                expect([200, 201])
                    .toContain(response.status);

                expect(
                    response.headers["retry-after"],
                ).toBeUndefined();
            }

            expect(await countUsers()).toBe(2);

            await expectCounters({
                SIGNUP: 2,
            });

            const blocked =
                await client.post(
                    "/api/auth/signup",
                    {
                        body: signupPayload(3),
                    },
                );

            expectRateLimited(blocked);

            expect(await countUsers()).toBe(2);

            await expectCounters({
                SIGNUP: 3,
            });
        });
    });

    it("counts failed refresh attempts and rejects attempts beyond the limit", async () => {
        await withRateLimitConfig(async () => {
            const client =
                runtime.createClient();

            for (let index = 0; index < 2; index++) {
                const response =
                    await client.post(
                        "/api/auth/refresh",
                        {
                            body: {},
                        },
                    );

                expect(response.status).toBe(401);

                expect(
                    response.headers["retry-after"],
                ).toBeUndefined();
            }

            await expectCounters({
                REFRESH: 2,
            });

            const blocked =
                await client.post(
                    "/api/auth/refresh",
                    {
                        body: {},
                    },
                );

            expectRateLimited(blocked);

            await expectCounters({
                REFRESH: 3,
            });
        });
    });

    it("isolates login signup and refresh counters without consuming the general API quota", async () => {
        await withRateLimitConfig(async () => {
            const client =
                runtime.createClient();

            for (const route of [
                "login",
                "signup",
                "refresh",
            ]) {
                const response =
                    await client.post(
                        `/api/auth/${route}`,
                        {
                            body: {
                                unexpected: true,
                            },
                        },
                    );

                expectValidationError(response);
            }

            await expectCounters({
                LOGIN: 1,
                SIGNUP: 1,
                REFRESH: 1,
            });

            const secondLogin =
                await client.post(
                    "/api/auth/login",
                    {
                        body: {
                            unexpected: true,
                        },
                    },
                );

            expectValidationError(secondLogin);

            const blockedLogin =
                await client.post(
                    "/api/auth/login",
                    {
                        body: {
                            unexpected: true,
                        },
                    },
                );

            expectRateLimited(blockedLogin);

            await expectCounters({
                LOGIN: 3,
                SIGNUP: 1,
                REFRESH: 1,
            });

            for (const route of [
                "signup",
                "refresh",
            ]) {
                const accepted =
                    await client.post(
                        `/api/auth/${route}`,
                        {
                            body: {
                                unexpected: true,
                            },
                        },
                    );

                expectValidationError(accepted);

                const blocked =
                    await client.post(
                        `/api/auth/${route}`,
                        {
                            body: {
                                unexpected: true,
                            },
                        },
                    );

                expectRateLimited(blocked);
            }

            await expectCounters({
                LOGIN: 3,
                SIGNUP: 3,
                REFRESH: 3,
            });

            expect(await countUsers()).toBe(0);
        });
    });

    it("applies the PUBLIC scope to logout exactly once per request", async () => {
        await withRateLimitConfig(async () => {
            const client =
                runtime.createClient();

            for (let index = 1; index <= 2; index++) {
                const response =
                    await client.post(
                        "/api/auth/logout",
                        {
                            body: {
                                unexpected: true,
                            },
                        },
                    );

                expectValidationError(response);

                await expectCounters({
                    PUBLIC: index,
                });
            }

            const blocked =
                await client.post(
                    "/api/auth/logout",
                    {
                        body: {
                            unexpected: true,
                        },
                    },
                );

            expectRateLimited(blocked);

            await expectCounters({
                PUBLIC: 3,
            });
        });
    });

    it("does not consume authentication rate limits for requests rejected before the routers", async () => {
        await withRateLimitConfig(async () => {
            const client =
                runtime.createClient();

            const deniedOrigin =
                await client.post(
                    "/api/auth/login",
                    {
                        origin:
                            "https://untrusted.example.invalid",

                        body: {},
                    },
                );

            expect(deniedOrigin.status)
                .toBe(403);

            expect(deniedOrigin.body.code)
                .toBe("FORBIDDEN");

            const malformedJson =
                await client.post(
                    "/api/auth/login",
                    {
                        body: '{"email":',
                    },
                );

            expect(malformedJson.status)
                .toBe(400);

            expect(malformedJson.body.code)
                .toBe("INVALID_JSON");

            await expectCounters({});

            const legitimate =
                await client.post(
                    "/api/auth/login",
                    {
                        body: {
                            unexpected: true,
                        },
                    },
                );

            expectValidationError(legitimate);

            await expectCounters({
                LOGIN: 1,
            });
        });
    });
});