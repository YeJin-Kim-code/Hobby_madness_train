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
    getAuthState,
    setAuthenticated,
    setInitializing,
    setUnauthenticated,
} from "../../../src/auth/authStore";

import {
    getAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    getAuthGeneration,
} from "../../../src/auth/authGeneration";

import {
    isRefreshInProgress,
} from "../../../src/auth/refreshManager";

import {
    getPendingRequestCount,
} from "../../../src/auth/refreshQueue";

import type {
    RefreshFailureKind,
} from "../../../src/auth/refreshFailure";

import {
    isAuthSyncSupported,
} from "../../../src/auth/authSyncPolicy";

import {
    closeAuthChannel,
} from "../../../src/auth/authChannel";

import {
    installAuthBrowserSync,
} from "../../helpers/auth-browser-sync.helper";

import {
    createUser,
    createOtherUser,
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
    mockNetworkError,
} from "../../mocks/responses";

const AUTH_USER = createUser();

const NEW_ACCOUNT_TOKEN =
    "synthetic-new-account-token";

const INTERNAL_MESSAGE =
    "synthetic-internal-refresh-error";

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

function installUnauthorizedEndpoint(
    path: string,
) {
    const calls = vi.fn();

    const authorizations: Array<
        string | null
    > = [];

    mockServer.use(
        http.get(
            apiUrl(path),
            ({ request }) => {
                calls();

                authorizations.push(
                    request.headers.get(
                        "authorization",
                    ),
                );

                return mockApiError(
                    401,
                    "SYNTHETIC_EXPIRED_TOKEN",
                    "Synthetic expired access token",
                );
            },
        ),
    );

    return {
        calls,
        authorizations,
    };
}

function installRefreshResponse(
    response: () => Response | Promise<Response>,
) {
    const calls = vi.fn();

    mockServer.use(
        http.post(
            apiUrl("/auth/refresh"),
            async () => {
                calls();

                return await response();
            },
        ),
    );

    return calls;
}

interface FailureCase {
    readonly label: string;
    readonly kind: RefreshFailureKind;
    readonly invalidateSession: boolean;
    readonly response: () => Response;
}

const failureCases: FailureCase[] = [
    {
        label: "expired or invalid refresh session",
        kind: "session-invalid",
        invalidateSession: true,
        response: () => mockApiError(
            401,
            "SYNTHETIC_INVALID_REFRESH",
            INTERNAL_MESSAGE,
        ),
    },
    {
        label: "forbidden refresh request",
        kind: "request-rejected",
        invalidateSession: false,
        response: () => mockApiError(
            403,
            "SYNTHETIC_REFRESH_FORBIDDEN",
            INTERNAL_MESSAGE,
        ),
    },
    {
        label: "refresh server unavailable",
        kind: "server-error",
        invalidateSession: false,
        response: () => mockApiError(
            503,
            "SYNTHETIC_REFRESH_UNAVAILABLE",
            INTERNAL_MESSAGE,
        ),
    },
    {
        label: "refresh network error",
        kind: "network-error",
        invalidateSession: false,
        response: () => mockNetworkError(),
    },
    {
        label: "malformed refresh response",
        kind: "unexpected-error",
        invalidateSession: false,
        response: () => mockJson({
            message: "Malformed synthetic response",
            data: {
                accessToken: "",
            },
        }),
    },
];

describe("Refresh failures and authentication retry protection", () => {
    let browserSync:
        ReturnType<typeof installAuthBrowserSync>;

    let initialGeneration: number;

    beforeEach(() => {
        browserSync =
            installAuthBrowserSync();

        setAuthenticated(
            AUTH_USER,
            TEST_ACCESS_TOKEN,
        );

        initialGeneration =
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

    async function expectRefreshIdle(): Promise<void> {
        await vi.waitFor(
            () => {
                expect(getPendingRequestCount())
                    .toBe(0);

                expect(isRefreshInProgress())
                    .toBe(false);

                expect(browserSync.getActiveLockCount())
                    .toBe(0);
            },
            {
                timeout: 3000,
                interval: 10,
            },
        );
    }

    function expectOriginalSession(): void {
        expect(getAuthState()).toEqual({
            status: "authenticated",
            user: AUTH_USER,
        });

        expect(getAccessToken())
            .toBe(TEST_ACCESS_TOKEN);

        expect(getAuthGeneration())
            .toBe(initialGeneration);
    }

    function expectInvalidatedSession(): void {
        expect(getAuthState()).toEqual({
            status: "unauthenticated",
            user: null,
        });

        expect(getAccessToken())
            .toBeNull();

        expect(getAuthGeneration())
            .toBe(initialGeneration + 1);
    }

    it.each(failureCases)(
        "handles $label without retrying the failed request",
        async ({
            kind,
            invalidateSession,
            response,
        }) => {
            const path =
                "/__st825/refresh-failure";

            const endpoint =
                installUnauthorizedEndpoint(path);

            const refreshCalls =
                installRefreshResponse(response);

            const result = await api.get(path).then(
                () => ({
                    ok: true as const,
                }),

                (error: unknown) => ({
                    ok: false as const,
                    error,
                }),
            );

            expect(result.ok).toBe(false);

            if (result.ok) {
                throw new Error(
                    "Unexpected successful API response",
                );
            }

            expect(result.error).toMatchObject({
                name: "RefreshFailure",
                kind,
            });

            expect(
                String(result.error),
            ).not.toContain(
                INTERNAL_MESSAGE,
            );

            await expectRefreshIdle();

            expect(endpoint.calls)
                .toHaveBeenCalledTimes(1);

            expect(refreshCalls)
                .toHaveBeenCalledTimes(1);

            expect(browserSync.request)
                .toHaveBeenCalledTimes(1);

            if (invalidateSession) {
                expectInvalidatedSession();
            } else {
                expectOriginalSession();
            }
        },
    );

    it("does not refresh again when the replayed request also returns 401", async () => {
        const path =
            "/__st825/repeated-401";

        const endpoint =
            installUnauthorizedEndpoint(path);

        const refreshCalls =
            installRefreshResponse(
                () => mockJson(
                    createRefreshResponse(),
                ),
            );

        await expect(
            api.get(path),
        ).rejects.toMatchObject({
            response: {
                status: 401,
            },
        });

        await expectRefreshIdle();

        expect(refreshCalls)
            .toHaveBeenCalledTimes(1);

        expect(endpoint.calls)
            .toHaveBeenCalledTimes(2);

        expect(endpoint.authorizations).toEqual([
            `Bearer ${TEST_ACCESS_TOKEN}`,
            `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
        ]);

        expect(browserSync.request)
            .toHaveBeenCalledTimes(1);

        expect(getAccessToken())
            .toBe(TEST_REFRESHED_ACCESS_TOKEN);

        expect(getAuthState()).toEqual({
            status: "authenticated",
            user: AUTH_USER,
        });
    });

    it("does not trigger refresh for unauthorized login signup or logout API requests", async () => {
        const authCalls = vi.fn();

        const refreshCalls =
            installRefreshResponse(
                () => mockJson(
                    createRefreshResponse(),
                ),
            );

        for (const path of [
            "/auth/login",
            "/auth/signup",
            "/auth/logout",
        ]) {
            mockServer.use(
                http.post(
                    apiUrl(path),
                    () => {
                        authCalls();

                        return mockApiError(
                            401,
                            "SYNTHETIC_AUTH_REJECTED",
                            "Synthetic authentication rejection",
                        );
                    },
                ),
            );

            await expect(
                api.post(path, {}),
            ).rejects.toMatchObject({
                response: {
                    status: 401,
                },
            });
        }

        expect(authCalls)
            .toHaveBeenCalledTimes(3);

        expect(refreshCalls)
            .not.toHaveBeenCalled();

        expect(browserSync.request)
            .not.toHaveBeenCalled();

        await expectRefreshIdle();

        expectOriginalSession();
    });

    it("does not refresh unauthorized requests from an unauthenticated user", async () => {
        setUnauthenticated();

        const path =
            "/__st825/unauthenticated";

        const endpoint =
            installUnauthorizedEndpoint(path);

        const refreshCalls =
            installRefreshResponse(
                () => mockJson(
                    createRefreshResponse(),
                ),
            );

        await expect(
            api.get(path),
        ).rejects.toMatchObject({
            response: {
                status: 401,
            },
        });

        expect(endpoint.authorizations)
            .toEqual([null]);

        expect(endpoint.calls)
            .toHaveBeenCalledTimes(1);

        expect(refreshCalls)
            .not.toHaveBeenCalled();

        expect(browserSync.request)
            .not.toHaveBeenCalled();

        await expectRefreshIdle();

        expectInvalidatedSession();
    });

    it("fails closed when the required browser synchronization API is unavailable", async () => {
        Object.defineProperty(
            navigator,
            "locks",
            {
                configurable: true,
                value: undefined,
            },
        );

        expect(isAuthSyncSupported())
            .toBe(false);

        const path =
            "/__st825/sync-unavailable";

        const endpoint =
            installUnauthorizedEndpoint(path);

        const refreshCalls =
            installRefreshResponse(
                () => mockJson(
                    createRefreshResponse(),
                ),
            );

        await expect(
            api.get(path),
        ).rejects.toMatchObject({
            name: "RefreshFailure",
            kind: "sync-unavailable",
        });

        await expectRefreshIdle();

        expect(endpoint.calls)
            .toHaveBeenCalledTimes(1);

        expect(refreshCalls)
            .not.toHaveBeenCalled();

        expect(browserSync.request)
            .not.toHaveBeenCalled();

        expectInvalidatedSession();
    });

    it("rejects all waiting requests after one shared refresh failure", async () => {
        const path =
            "/__st825/concurrent-failure";

        const gate = deferred();

        const endpoint =
            installUnauthorizedEndpoint(path);

        const refreshCalls =
            installRefreshResponse(async () => {
                await gate.promise;

                return mockApiError(
                    401,
                    "SYNTHETIC_INVALID_REFRESH",
                    "Synthetic shared refresh failure",
                );
            });

        const requests = Array.from(
            { length: 4 },
            (_, index) => track(
                api.get(path, {
                    params: {
                        requestId: index,
                    },
                }),
            ),
        );

        try {
            await vi.waitFor(
                () => {
                    expect(refreshCalls)
                        .toHaveBeenCalledTimes(1);

                    expect(getPendingRequestCount())
                        .toBe(4);

                    expect(isRefreshInProgress())
                        .toBe(true);
                },
                {
                    timeout: 3000,
                    interval: 10,
                },
            );

            gate.resolve();

            const results =
                await Promise.allSettled(requests);

            for (const result of results) {
                expect(result.status)
                    .toBe("rejected");

                if (result.status === "rejected") {
                    expect(result.reason)
                        .toMatchObject({
                            name: "RefreshFailure",
                            kind: "session-invalid",
                        });
                }
            }

            await expectRefreshIdle();

            expect(endpoint.calls)
                .toHaveBeenCalledTimes(4);

            expect(refreshCalls)
                .toHaveBeenCalledTimes(1);

            expect(browserSync.request)
                .toHaveBeenCalledTimes(1);

            expectInvalidatedSession();
        } finally {
            gate.resolve();

            await Promise.allSettled(requests);
        }
    });

    it("does not replay a request cancelled while waiting for a successful refresh", async () => {
        const path =
            "/__st825/cancelled-request";

        const gate = deferred();

        const controller =
            new AbortController();

        const endpoint =
            installUnauthorizedEndpoint(path);

        const refreshCalls =
            installRefreshResponse(async () => {
                await gate.promise;

                return mockJson(
                    createRefreshResponse(),
                );
            });

        const pending = track(
            api.get(path, {
                signal: controller.signal,
            }),
        );

        try {
            await vi.waitFor(
                () => {
                    expect(refreshCalls)
                        .toHaveBeenCalledTimes(1);

                    expect(getPendingRequestCount())
                        .toBe(1);
                },
                {
                    timeout: 3000,
                    interval: 10,
                },
            );

            controller.abort();

            gate.resolve();

            await expect(pending)
                .rejects.toThrow(/cancel/i);

            await expectRefreshIdle();

            expect(endpoint.calls)
                .toHaveBeenCalledTimes(1);

            expect(refreshCalls)
                .toHaveBeenCalledTimes(1);

            expect(getAccessToken())
                .toBe(TEST_REFRESHED_ACCESS_TOKEN);

            expect(getAuthState()).toEqual({
                status: "authenticated",
                user: AUTH_USER,
            });

            expect(getAuthGeneration())
                .toBe(initialGeneration);
        } finally {
            gate.resolve();

            await Promise.allSettled([
                pending,
            ]);
        }
    });

    it("prevents an old refresh result from overwriting a newly authenticated account", async () => {
        const path =
            "/__st825/stale-refresh";

        const gate = deferred();

        const newUser =
            createOtherUser();

        const endpoint =
            installUnauthorizedEndpoint(path);

        const refreshCalls =
            installRefreshResponse(async () => {
                await gate.promise;

                return mockJson(
                    createRefreshResponse(),
                );
            });

        const pending = track(
            api.get(path),
        );

        try {
            await vi.waitFor(
                () => {
                    expect(refreshCalls)
                        .toHaveBeenCalledTimes(1);

                    expect(getPendingRequestCount())
                        .toBe(1);
                },
                {
                    timeout: 3000,
                    interval: 10,
                },
            );

            setAuthenticated(
                newUser,
                NEW_ACCOUNT_TOKEN,
            );

            await expect(pending)
                .rejects.toMatchObject({
                    name: "AuthGenerationChangedError",
                });

            expect(getAccessToken())
                .toBe(NEW_ACCOUNT_TOKEN);

            gate.resolve();

            await expectRefreshIdle();

            expect(endpoint.calls)
                .toHaveBeenCalledTimes(1);

            expect(refreshCalls)
                .toHaveBeenCalledTimes(1);

            expect(getAuthState()).toEqual({
                status: "authenticated",
                user: newUser,
            });

            expect(getAccessToken())
                .toBe(NEW_ACCOUNT_TOKEN);

            expect(getAccessToken())
                .not.toBe(
                    TEST_REFRESHED_ACCESS_TOKEN,
                );

            expect(getAuthGeneration())
                .toBe(initialGeneration + 1);
        } finally {
            gate.resolve();

            await Promise.allSettled([
                pending,
            ]);
        }
    });
});