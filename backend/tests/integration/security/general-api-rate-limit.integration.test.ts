import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import type {
    Response as HttpResponse,
} from "supertest";

import type {
    HttpTestClient,
} from "../../helpers/http-client.helper";

import {
    useRealTestApplication,
} from "../../helpers/real-app.helper";

import {
    createIpRateLimitKey,
    createUserRateLimitKey,
} from "../../../src/utils/rate-limit-key.util";

const REQUEST_LIMIT = 2;
const WINDOW_SECONDS = 86400;

const PASSWORD =
    "FixturePassword!123";

type GeneralScope =
    | "PUBLIC"
    | "AUTHENTICATED";

interface ExpectedCounter {
    scope: GeneralScope;
    subjectHash?: string;
    requestCount: number;
}

async function withGeneralLimits(
    callback: () => Promise<void>,
): Promise<void> {
    vi.stubEnv(
        "RATE_LIMIT_PUBLIC_MAX",
        String(REQUEST_LIMIT),
    );

    vi.stubEnv(
        "RATE_LIMIT_AUTHENTICATED_MAX",
        String(REQUEST_LIMIT),
    );

    vi.stubEnv(
        "RATE_LIMIT_PUBLIC_WINDOW_SECONDS",
        String(WINDOW_SECONDS),
    );

    vi.stubEnv(
        "RATE_LIMIT_AUTHENTICATED_WINDOW_SECONDS",
        String(WINDOW_SECONDS),
    );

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
        .toBeLessThanOrEqual(WINDOW_SECONDS);
}

function expectSuccess(
    response: HttpResponse,
): void {
    expect(response.status).toBe(200);

    expect(response.headers["retry-after"])
        .toBeUndefined();
}

function forgeTokenSignature(
    token: string,
): string {
    const parts = token.split(".");

    expect(parts).toHaveLength(3);

    const signature = parts[2];

    if (
        signature === undefined ||
        signature.length === 0
    ) {
        throw new Error(
            "Expected JWT signature",
        );
    }

    parts[2] =
        (
            signature.charAt(0) === "A"
                ? "B"
                : "A"
        ) +
        signature.slice(1);

    const forged = parts.join(".");

    expect(forged).not.toBe(token);

    return forged;
}

describe("General API rate limit integration", () => {
    const runtime = useRealTestApplication();

    async function createUser(
        client: HttpTestClient,
        index: number,
    ) {
        const email =
            `st805-fixture-${index}@example.com`;

        const signup =
            await client.post(
                "/api/auth/signup",
                {
                    body: {
                        email,
                        password: PASSWORD,
                        nickname:
                            `general-limit-${index}`,
                    },
                },
            );

        expect([200, 201])
            .toContain(signup.status);

        const login =
            await client.post(
                "/api/auth/login",
                {
                    body: {
                        email,
                        password: PASSWORD,
                    },
                },
            );

        expect(login.status).toBe(200);

        const token: unknown =
            login.body.accessToken ??
            login.body.data?.accessToken;

        if (
            typeof token !== "string" ||
            token.length === 0
        ) {
            throw new Error(
                "Login access token missing",
            );
        }

        const rows =
            await runtime.getDataSource().query(
                "SELECT id FROM users WHERE email = ?",
                [email],
            ) as {
                id: number | string;
            }[];

        expect(rows).toHaveLength(1);

        const row = rows[0];

        if (!row) {
            throw new Error(
                "Fixture user not found",
            );
        }

        const userId = Number(row.id);

        expect(Number.isSafeInteger(userId))
            .toBe(true);

        expect(userId).toBeGreaterThan(0);

        return {
            userId,
            token,
            subjectHash:
                createUserRateLimitKey(userId),
        };
    }

    async function readGeneralCounters() {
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
                scope: GeneralScope;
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
        expected: ExpectedCounter[],
    ): Promise<void> {
        const rows =
            await readGeneralCounters();

        expect(rows)
            .toHaveLength(expected.length);

        for (const counter of expected) {
            const matches = rows.filter(row =>
                row.scope === counter.scope &&
                (
                    counter.subjectHash === undefined ||
                    row.subjectHash ===
                        counter.subjectHash
                ),
            );

            expect(matches).toHaveLength(1);

            expect(matches[0])
                .toMatchObject(counter);
        }

        for (const row of rows) {
            expect(row.subjectHash)
                .toMatch(/^[a-f0-9]{64}$/);

            if (row.scope === "PUBLIC") {
                expect([
                    createIpRateLimitKey(
                        "127.0.0.1",
                    ),

                    createIpRateLimitKey(
                        "::1",
                    ),
                ]).toContain(row.subjectHash);
            }
        }
    }

    it("shares one public IP limit across multiple general API endpoints", async () => {
        await withGeneralLimits(async () => {
            const client =
                runtime.createClient();

            expectSuccess(
                await client.get(
                    "/api/posts",
                ),
            );

            const deniedAuth =
                await client.get(
                    "/api/mypage",
                );

            expect(deniedAuth.status)
                .toBe(401);

            await expectCounters([
                {
                    scope: "PUBLIC",
                    requestCount: 2,
                },
            ]);

            expectRateLimited(
                await client.get(
                    "/api/posts",
                ),
            );

            expectRateLimited(
                await client.get(
                    "/api/mypage",
                ),
            );

            await expectCounters([
                {
                    scope: "PUBLIC",
                    requestCount: 3,
                },
            ]);
        });
    });

    it("shares one authenticated user limit across endpoints despite changed forwarding headers", async () => {
        await withGeneralLimits(async () => {
            const client =
                runtime.createClient();

            const user =
                await createUser(client, 1);

            expectSuccess(
                await client.get(
                    "/api/posts",
                    {
                        accessToken: user.token,

                        headers: {
                            "X-Forwarded-For":
                                "192.0.2.10",
                        },
                    },
                ),
            );

            expectSuccess(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: user.token,

                        headers: {
                            "X-Forwarded-For":
                                "192.0.2.11",
                        },
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "AUTHENTICATED",
                    subjectHash: user.subjectHash,
                    requestCount: 2,
                },
            ]);

            expectRateLimited(
                await client.get(
                    "/api/posts",
                    {
                        accessToken: user.token,

                        headers: {
                            "X-Forwarded-For":
                                "192.0.2.12",
                        },
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "AUTHENTICATED",
                    subjectHash: user.subjectHash,
                    requestCount: 3,
                },
            ]);
        });
    });

    it("isolates public and authenticated quotas on the same connection address", async () => {
        await withGeneralLimits(async () => {
            const client =
                runtime.createClient();

            const user =
                await createUser(client, 1);

            for (let index = 0; index < 2; index++) {
                expectSuccess(
                    await client.get(
                        "/api/posts",
                    ),
                );
            }

            expectRateLimited(
                await client.get(
                    "/api/posts",
                ),
            );

            for (let index = 0; index < 2; index++) {
                expectSuccess(
                    await client.get(
                        "/api/mypage",
                        {
                            accessToken: user.token,
                        },
                    ),
                );
            }

            expectRateLimited(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: user.token,
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "PUBLIC",
                    requestCount: 3,
                },
                {
                    scope: "AUTHENTICATED",
                    subjectHash: user.subjectHash,
                    requestCount: 3,
                },
            ]);
        });
    });

    it("gives two authenticated users independent quotas even when they share one IP", async () => {
        await withGeneralLimits(async () => {
            const client =
                runtime.createClient();

            const first =
                await createUser(client, 1);

            const second =
                await createUser(client, 2);

            expect(first.userId)
                .not.toBe(second.userId);

            expect(first.subjectHash)
                .not.toBe(second.subjectHash);

            for (let index = 0; index < 2; index++) {
                expectSuccess(
                    await client.get(
                        "/api/mypage",
                        {
                            accessToken:
                                first.token,
                        },
                    ),
                );
            }

            expectRateLimited(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: first.token,
                    },
                ),
            );

            expectSuccess(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: second.token,
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "AUTHENTICATED",
                    subjectHash:
                        first.subjectHash,
                    requestCount: 3,
                },
                {
                    scope: "AUTHENTICATED",
                    subjectHash:
                        second.subjectHash,
                    requestCount: 1,
                },
            ]);

            expectSuccess(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: second.token,
                    },
                ),
            );

            expectRateLimited(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: second.token,
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "AUTHENTICATED",
                    subjectHash:
                        first.subjectHash,
                    requestCount: 3,
                },
                {
                    scope: "AUTHENTICATED",
                    subjectHash:
                        second.subjectHash,
                    requestCount: 3,
                },
            ]);
        });
    });

    it("keeps forged and malformed access tokens under the public IP quota", async () => {
        await withGeneralLimits(async () => {
            const client =
                runtime.createClient();

            const user =
                await createUser(client, 1);

            const forged =
                forgeTokenSignature(user.token);

            expectSuccess(
                await client.get(
                    "/api/posts",
                    {
                        accessToken: forged,
                    },
                ),
            );

            expectSuccess(
                await client.get(
                    "/api/posts",
                    {
                        headers: {
                            Authorization:
                                "Bearer invalid token",
                        },
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "PUBLIC",
                    requestCount: 2,
                },
            ]);

            expectRateLimited(
                await client.get(
                    "/api/posts",
                    {
                        accessToken:
                            "not-a-valid-jwt",
                    },
                ),
            );

            expectSuccess(
                await client.get(
                    "/api/mypage",
                    {
                        accessToken: user.token,
                    },
                ),
            );

            await expectCounters([
                {
                    scope: "PUBLIC",
                    requestCount: 3,
                },
                {
                    scope: "AUTHENTICATED",
                    subjectHash:
                        user.subjectHash,
                    requestCount: 1,
                },
            ]);
        });
    });

    it("does not consume API quotas for OPTIONS health or readiness requests", async () => {
        await withGeneralLimits(async () => {
            const client =
                runtime.createClient();

            const health =
                await client.get(
                    "/health",
                );

            expectSuccess(health);

            const readiness =
                await client.get(
                    "/ready",
                );

            expectSuccess(readiness);

            const preflight =
                await client.options(
                    "/api/posts",
                    {
                        headers: {
                            "Access-Control-Request-Method":
                                "GET",
                        },
                    },
                );

            expect(preflight.status)
                .toBe(204);

            const ordinaryOptions =
                await client.options(
                    "/api/posts",
                    {
                        origin: false,
                    },
                );

            expect(ordinaryOptions.status)
                .toBeLessThan(500);

            await expectCounters([]);

            expectSuccess(
                await client.get(
                    "/api/posts",
                ),
            );

            await expectCounters([
                {
                    scope: "PUBLIC",
                    requestCount: 1,
                },
            ]);
        });
    });
});