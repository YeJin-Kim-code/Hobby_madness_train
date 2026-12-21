import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    http,
} from "msw";

import api from "../../../src/api/client";

import {
    refreshAccessToken,
    isRefreshInProgress,
} from "../../../src/auth/refreshManager";

import {
    getPendingRequestCount,
} from "../../../src/auth/refreshQueue";

import {
    getAuthState,
    setAuthenticated,
    setInitializing,
} from "../../../src/auth/authStore";

import {
    getAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    getAuthGeneration,
} from "../../../src/auth/authGeneration";

import {
    closeAuthChannel,
} from "../../../src/auth/authChannel";

import {
    installAuthBrowserSync,
} from "../../helpers/auth-browser-sync.helper";

import {
    createUser,
    createRefreshResponse,
    TEST_ACCESS_TOKEN,
    TEST_REFRESHED_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
} from "../../fixtures/api";

import {
    mockServer,
} from "../../mocks/server";

import {
    mockApiError,
    mockJson,
    mockSuccess,
} from "../../mocks/responses";

const AUTH_USER = createUser();

const SECOND_REFRESHED_TOKEN =
    "synthetic-second-refreshed-token";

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

function track<T>(promise: Promise<T>): Promise<T> {
    void promise.catch(() => {});

    return promise;
}

function installGatedRefresh() {
    const gate = deferred();

    const calls = vi.fn();

    mockServer.use(
        http.post(
            apiUrl("/auth/refresh"),
            async ({ request }) => {
                calls();

                expect(
                    request.headers.get("authorization"),
                ).toBeNull();

                expect(await request.json())
                    .toEqual({});

                await gate.promise;

                return mockJson(
                    createRefreshResponse(),
                );
            },
        ),
    );

    return {
        calls,
        release: gate.resolve,
    };
}

interface RequestObservation {
    method: string;
    authorization: string | null;
    idempotencyKey: string | null;
    body: unknown;
}

function installProtectedGet(path: string) {
    const observations = new Map<
        string,
        string[]
    >();

    mockServer.use(
        http.get(
            apiUrl(path),
            ({ request }) => {
                const url = new URL(
                    request.url,
                );

                const id =
                    url.searchParams.get("id") ??
                    "missing-id";

                const authorization =
                    request.headers.get(
                        "authorization",
                    ) ?? "missing-token";

                const previous =
                    observations.get(id) ?? [];

                previous.push(authorization);

                observations.set(id, previous);

                if (
                    authorization ===
                    `Bearer ${TEST_ACCESS_TOKEN}`
                ) {
                    return mockApiError(
                        401,
                        "SYNTHETIC_EXPIRED_TOKEN",
                        "Synthetic expired token",
                    );
                }

                if (
                    authorization ===
                    `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`
                ) {
                    return mockSuccess({
                        id,
                    });
                }

                return mockApiError(
                    500,
                    "UNEXPECTED_TOKEN",
                    "Unexpected test authorization",
                );
            },
        ),
    );

    return observations;
}

describe("Concurrent authentication refresh single-flight", () => {
    let browserSync:
        ReturnType<typeof installAuthBrowserSync>;

    let originalGeneration: number;

    beforeEach(() => {
        browserSync =
            installAuthBrowserSync();

        setAuthenticated(
            AUTH_USER,
            TEST_ACCESS_TOKEN,
        );

        originalGeneration =
            getAuthGeneration();
    });

    afterEach(() => {
        try {
            setInitializing();
            closeAuthChannel();
        } finally {
            browserSync.restore();
        }
    });

    async function expectPendingRequests(
        expected: number,
        calls: ReturnType<typeof vi.fn>,
    ): Promise<void> {
        await vi.waitFor(
            () => {
                expect(calls)
                    .toHaveBeenCalledTimes(1);

                expect(getPendingRequestCount())
                    .toBe(expected);

                expect(isRefreshInProgress())
                    .toBe(true);

                expect(browserSync.getActiveLockCount())
                    .toBe(1);
            },
            {
                timeout: 3000,
                interval: 10,
            },
        );
    }

    function expectCompletedRefresh(
        expectedLockCalls = 1,
        token = TEST_REFRESHED_ACCESS_TOKEN,
    ): void {
        expect(getAccessToken())
            .toBe(token);

        expect(getAuthState()).toEqual({
            status: "authenticated",
            user: AUTH_USER,
        });

        expect(getAuthGeneration())
            .toBe(originalGeneration);

        expect(getPendingRequestCount())
            .toBe(0);

        expect(isRefreshInProgress())
            .toBe(false);

        expect(browserSync.request)
            .toHaveBeenCalledTimes(
                expectedLockCalls,
            );

        expect(browserSync.getActiveLockCount())
            .toBe(0);

        expect(browserSync.getMaxActiveLockCount())
            .toBe(1);
    }

    it("coalesces eight simultaneous unauthorized GET requests into one refresh", async () => {
        const path =
            "/__st824/parallel-get";

        const observations =
            installProtectedGet(path);

        const refresh =
            installGatedRefresh();

        const ids = Array.from(
            { length: 8 },
            (_, index) => `request-${index + 1}`,
        );

        const requests = ids.map((id) => {
            return track(
                api.get(path, {
                    params: { id },
                }),
            );
        });

        try {
            await expectPendingRequests(
                8,
                refresh.calls,
            );

            expect(observations.size)
                .toBe(8);

            for (const id of ids) {
                expect(observations.get(id)).toEqual([
                    `Bearer ${TEST_ACCESS_TOKEN}`,
                ]);
            }

            refresh.release();

            const responses =
                await Promise.all(requests);

            expect(
                responses.map(
                    response =>
                        response.data.data.id,
                ),
            ).toEqual(ids);

            for (const id of ids) {
                expect(observations.get(id)).toEqual([
                    `Bearer ${TEST_ACCESS_TOKEN}`,
                    `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
                ]);
            }

            expect(refresh.calls)
                .toHaveBeenCalledTimes(1);

            expectCompletedRefresh();
        } finally {
            refresh.release();

            await Promise.allSettled(requests);
        }
    });

    it("coalesces mixed HTTP methods while preserving each mutation payload and key", async () => {
        const path = "/__st824/mixed";

        const refresh =
            installGatedRefresh();

        const observations = new Map<
            string,
            RequestObservation[]
        >();

        const cases = [
            {
                id: "get",
                method: "GET",
                body: null,
                key: null,
            },
            {
                id: "post",
                method: "POST",
                body: {
                    title: "Create post",
                },
                key: "12345678-1234-4123-8123-123456789001",
            },
            {
                id: "put",
                method: "PUT",
                body: {
                    title: "Update post",
                },
                key: "12345678-1234-4123-8123-123456789002",
            },
            {
                id: "patch",
                method: "PATCH",
                body: {
                    goalAchieved: true,
                },
                key: "12345678-1234-4123-8123-123456789003",
            },
            {
                id: "delete",
                method: "DELETE",
                body: null,
                key: "12345678-1234-4123-8123-123456789004",
            },
        ] as const;

        mockServer.use(
            http.all(
                apiUrl(`${path}/:id`),
                async ({ request }) => {
                    const url = new URL(
                        request.url,
                    );

                    const id =
                        url.pathname.split("/").pop() ??
                        "missing-id";

                    const authorization =
                        request.headers.get(
                            "authorization",
                        );

                    const body =
                        request.method === "GET" ||
                        request.method === "DELETE"
                            ? null
                            : await request.json();

                    const previous =
                        observations.get(id) ?? [];

                    previous.push({
                        method: request.method,
                        authorization,
                        idempotencyKey:
                            request.headers.get(
                                "idempotency-key",
                            ),
                        body,
                    });

                    observations.set(
                        id,
                        previous,
                    );

                    if (
                        authorization ===
                        `Bearer ${TEST_ACCESS_TOKEN}`
                    ) {
                        return mockApiError(
                            401,
                            "SYNTHETIC_EXPIRED_TOKEN",
                            "Synthetic expired token",
                        );
                    }

                    if (
                        authorization ===
                        `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`
                    ) {
                        return mockSuccess({
                            id,
                        });
                    }

                    return mockApiError(
                        500,
                        "UNEXPECTED_TOKEN",
                        "Unexpected test token",
                    );
                },
            ),
        );

        const requests = cases.map((item) => {
            return track(
                api.request({
                    method: item.method,
                    url: `${path}/${item.id}`,

                    ...(item.body === null
                        ? {}
                        : { data: item.body }),

                    headers: item.key === null
                        ? {}
                        : {
                            "Idempotency-Key": item.key,
                        },
                }),
            );
        });

        try {
            await expectPendingRequests(
                5,
                refresh.calls,
            );

            refresh.release();

            const responses =
                await Promise.all(requests);

            expect(
                responses.map(
                    response =>
                        response.data.data.id,
                ),
            ).toEqual(
                cases.map(item => item.id),
            );

            for (const item of cases) {
                expect(
                    observations.get(item.id),
                ).toEqual([
                    {
                        method: item.method,
                        authorization:
                            `Bearer ${TEST_ACCESS_TOKEN}`,
                        idempotencyKey: item.key,
                        body: item.body,
                    },
                    {
                        method: item.method,
                        authorization:
                            `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
                        idempotencyKey: item.key,
                        body: item.body,
                    },
                ]);
            }

            expect(refresh.calls)
                .toHaveBeenCalledTimes(1);

            expectCompletedRefresh();
        } finally {
            refresh.release();

            await Promise.allSettled(requests);
        }
    });

    it("shares the same refresh manager promise across six concurrent refresh callers", async () => {
        const refresh =
            installGatedRefresh();

        const requests = Array.from(
            { length: 6 },
            () => track(
                refreshAccessToken(),
            ),
        );

        try {
            for (const request of requests) {
                expect(request)
                    .toBe(requests[0]);
            }

            await vi.waitFor(
                () => {
                    expect(refresh.calls)
                        .toHaveBeenCalledTimes(1);

                    expect(isRefreshInProgress())
                        .toBe(true);
                },
                { timeout: 3000 },
            );

            expect(getPendingRequestCount())
                .toBe(0);

            refresh.release();

            expect(
                await Promise.all(requests),
            ).toEqual(
                Array(6).fill(
                    TEST_REFRESHED_ACCESS_TOKEN,
                ),
            );

            expect(refresh.calls)
                .toHaveBeenCalledTimes(1);

            expect(browserSync.request)
                .toHaveBeenCalledTimes(1);

            expect(browserSync.getActiveLockCount())
                .toBe(0);

            expect(isRefreshInProgress())
                .toBe(false);

            // The refresh manager returns the new token.
            // The API interceptor owns the memory update.
            expect(getAccessToken())
                .toBe(TEST_ACCESS_TOKEN);

            expect(getAuthGeneration())
                .toBe(originalGeneration);
        } finally {
            refresh.release();

            await Promise.allSettled(requests);
        }
    });

    it("joins requests arriving after the refresh operation has already started", async () => {
        const path =
            "/__st824/late-arrivals";

        const observations =
            installProtectedGet(path);

        const refresh =
            installGatedRefresh();

        const firstIds = [
            "first-1",
            "first-2",
        ];

        const lateIds = [
            "late-1",
            "late-2",
            "late-3",
        ];

        const requests = firstIds.map((id) => {
            return track(
                api.get(path, {
                    params: { id },
                }),
            );
        });

        try {
            await expectPendingRequests(
                2,
                refresh.calls,
            );

            for (const id of lateIds) {
                requests.push(
                    track(
                        api.get(path, {
                            params: { id },
                        }),
                    ),
                );
            }

            await expectPendingRequests(
                5,
                refresh.calls,
            );

            expect(browserSync.request)
                .toHaveBeenCalledTimes(1);

            refresh.release();

            const responses =
                await Promise.all(requests);

            const allIds = [
                ...firstIds,
                ...lateIds,
            ];

            expect(
                responses.map(
                    response =>
                        response.data.data.id,
                ),
            ).toEqual(allIds);

            for (const id of allIds) {
                expect(observations.get(id)).toEqual([
                    `Bearer ${TEST_ACCESS_TOKEN}`,
                    `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
                ]);
            }

            expect(refresh.calls)
                .toHaveBeenCalledTimes(1);

            expectCompletedRefresh();
        } finally {
            refresh.release();

            await Promise.allSettled(requests);
        }
    });

    it("allows a new independent refresh cycle after the previous cycle completes", async () => {
        const path =
            "/__st824/sequential-cycles";

        const requestTokens: Array<
            string | null
        > = [];

        const refreshCalls = vi.fn();

        let cycle = 0;

        mockServer.use(
            http.get(
                apiUrl(path),
                ({ request }) => {
                    const authorization =
                        request.headers.get(
                            "authorization",
                        );

                    requestTokens.push(
                        authorization,
                    );

                    if (
                        requestTokens.length === 1 ||
                        requestTokens.length === 3
                    ) {
                        return mockApiError(
                            401,
                            "SYNTHETIC_EXPIRED_TOKEN",
                            "Synthetic expired token",
                        );
                    }

                    return mockSuccess({
                        authorization,
                    });
                },
            ),

            http.post(
                apiUrl("/auth/refresh"),
                () => {
                    refreshCalls();

                    cycle += 1;

                    if (cycle === 1) {
                        return mockJson(
                            createRefreshResponse(
                                TEST_REFRESHED_ACCESS_TOKEN,
                            ),
                        );
                    }

                    return mockJson(
                        createRefreshResponse(
                            SECOND_REFRESHED_TOKEN,
                        ),
                    );
                },
            ),
        );

        const first =
            await api.get(path);

        expect(first.data.data.authorization)
            .toBe(
                `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
            );

        expectCompletedRefresh();

        const second =
            await api.get(path);

        expect(second.data.data.authorization)
            .toBe(
                `Bearer ${SECOND_REFRESHED_TOKEN}`,
            );

        expect(requestTokens).toEqual([
            `Bearer ${TEST_ACCESS_TOKEN}`,
            `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
            `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
            `Bearer ${SECOND_REFRESHED_TOKEN}`,
        ]);

        expect(refreshCalls)
            .toHaveBeenCalledTimes(2);

        expectCompletedRefresh(
            2,
            SECOND_REFRESHED_TOKEN,
        );
    });
});