import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from "vitest";

import {
    http,
    HttpResponse,
} from "msw";

import api from "../../../src/api/client";

import authClient from "../../../src/auth/authClient";

import {
    createPost as createPostApi,
    updatePost,
    deletePost,
} from "../../../src/api/post";

import {
    updateRecord,
} from "../../../src/api/recordApi";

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
    isRefreshInProgress,
} from "../../../src/auth/refreshManager";

import {
    getPendingRequestCount,
} from "../../../src/auth/refreshQueue";

import {
    closeAuthChannel,
} from "../../../src/auth/authChannel";

import {
    isAuthSyncSupported,
} from "../../../src/auth/authSyncPolicy";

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
    createPost,
    createPostRequest,
    createRecord,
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

const IDEMPOTENCY_KEY =
    "12345678-1234-4123-8123-123456789abc";

type HttpMethod =
    | "GET"
    | "POST"
    | "PUT"
    | "PATCH"
    | "DELETE";

interface RequestSnapshot {
    method: string;
    url: string;
    authorization: string | null;
    idempotencyKey: string | null;
    traceHeader: string | null;
    body: unknown;
}

function createReplayScenario(
    method: HttpMethod,
    path: string,
    successResponse: () => Response,
) {
    const events: string[] = [];

    const requests: RequestSnapshot[] = [];

    const refreshRequests: Array<{
        authorization: string | null;
        body: unknown;
    }> = [];

    const methodHandlers = {
        GET: http.get,
        POST: http.post,
        PUT: http.put,
        PATCH: http.patch,
        DELETE: http.delete,
    };

    const handler = methodHandlers[method];

    mockServer.use(
        handler(
            apiUrl(path),
            async ({ request }) => {
                const body =
                    method === "GET" ||
                    method === "DELETE"
                        ? null
                        : await request.json();

                requests.push({
                    method: request.method,
                    url: request.url,
                    authorization:
                        request.headers.get(
                            "authorization",
                        ),
                    idempotencyKey:
                        request.headers.get(
                            "idempotency-key",
                        ),
                    traceHeader:
                        request.headers.get(
                            "x-test-trace",
                        ),
                    body,
                });

                if (requests.length === 1) {
                    events.push("original.401");

                    return mockApiError(
                        401,
                        "SYNTHETIC_ACCESS_TOKEN_EXPIRED",
                        "Synthetic expired access token",
                    );
                }

                if (requests.length === 2) {
                    events.push("replay.success");

                    return successResponse();
                }

                events.push("unexpected.retry");

                return mockApiError(
                    500,
                    "UNEXPECTED_RETRY",
                    "Unexpected repeated request",
                );
            },
        ),

        http.post(
            apiUrl("/auth/refresh"),
            async ({ request }) => {
                events.push("refresh.success");

                refreshRequests.push({
                    authorization:
                        request.headers.get(
                            "authorization",
                        ),
                    body: await request.json(),
                });

                return mockJson(
                    createRefreshResponse(),
                );
            },
        ),
    );

    return {
        events,
        requests,
        refreshRequests,
    };
}

describe("Authentication refresh success and original request replay", () => {
    let browserSync:
        ReturnType<typeof installAuthBrowserSync>;

    let sessionGeneration: number;

    beforeEach(() => {
        browserSync =
            installAuthBrowserSync();

        setAuthenticated(
            AUTH_USER,
            TEST_ACCESS_TOKEN,
        );

        sessionGeneration =
            getAuthGeneration();

        expect(isAuthSyncSupported())
            .toBe(true);
    });

    afterEach(() => {
        try {
            setInitializing();
            closeAuthChannel();
        } finally {
            browserSync.restore();
        }
    });

    function expectSuccessfulReplay(
        scenario: ReturnType<
            typeof createReplayScenario
        >,
        method: HttpMethod,
        expectedBody: unknown,
        expectedKey: string | null,
    ): void {
        expect(scenario.events).toEqual([
            "original.401",
            "refresh.success",
            "replay.success",
        ]);

        expect(scenario.requests)
            .toHaveLength(2);

        expect(scenario.refreshRequests).toEqual([
            {
                authorization: null,
                body: {},
            },
        ]);

        expect(scenario.requests[0])
            .toMatchObject({
                method,
                authorization:
                    `Bearer ${TEST_ACCESS_TOKEN}`,
                idempotencyKey: expectedKey,
                body: expectedBody,
            });

        expect(scenario.requests[1])
            .toMatchObject({
                method,
                authorization:
                    `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
                idempotencyKey: expectedKey,
                body: expectedBody,
            });

        expect(scenario.requests[1]?.url)
            .toBe(scenario.requests[0]?.url);

        expect(getAccessToken())
            .toBe(TEST_REFRESHED_ACCESS_TOKEN);

        expect(getAuthState()).toEqual({
            status: "authenticated",
            user: AUTH_USER,
        });

        expect(getAuthGeneration())
            .toBe(sessionGeneration);

        expect(authClient.defaults.withCredentials)
            .toBe(true);

        expect(browserSync.request)
            .toHaveBeenCalledTimes(1);

        expect(browserSync.request)
            .toHaveBeenCalledWith(
                "hobbystamp:auth-session",
                expect.objectContaining({
                    mode: "exclusive",
                }),
                expect.any(Function),
            );

        expect(browserSync.getMaxActiveLockCount())
            .toBe(1);

        expect(browserSync.getActiveLockCount())
            .toBe(0);

        expect(getPendingRequestCount())
            .toBe(0);

        expect(isRefreshInProgress())
            .toBe(false);

        expect(window.localStorage.length)
            .toBe(0);

        expect(window.sessionStorage.length)
            .toBe(0);
    }

    it("refreshes an expired token and replays GET with unchanged query and custom headers", async () => {
        const path = "/__st823/protected";

        const scenario = createReplayScenario(
            "GET",
            path,
            () => mockSuccess({
                protectedData: "available",
            }),
        );

        const response = await api.get(
            path,
            {
                params: {
                    page: 2,
                    filter: "reading",
                },

                headers: {
                    "X-Test-Trace":
                        "st823-get-trace",
                },
            },
        );

        expect(response.status).toBe(200);

        expect(response.data.data).toEqual({
            protectedData: "available",
        });

        expectSuccessfulReplay(
            scenario,
            "GET",
            null,
            null,
        );

        for (const request of scenario.requests) {
            const url = new URL(request.url);

            expect(url.searchParams.get("page"))
                .toBe("2");

            expect(url.searchParams.get("filter"))
                .toBe("reading");

            expect(request.traceHeader)
                .toBe("st823-get-trace");
        }
    });

    it("replays POST creation using the original payload and idempotency key", async () => {
        const post = createPost();

        const payload =
            createPostRequest(post);

        const scenario = createReplayScenario(
            "POST",
            "/posts",
            () => mockSuccess(
                post,
                "Post created",
                201,
            ),
        );

        const result = await createPostApi(
            payload,
            IDEMPOTENCY_KEY,
        );

        expect(result).toEqual(post);

        expectSuccessfulReplay(
            scenario,
            "POST",
            payload,
            IDEMPOTENCY_KEY,
        );
    });

    it("replays PUT updates without changing the target or idempotency key", async () => {
        const post = createPost({
            title: "Updated post",
            content: "Updated post content",
        });

        const payload =
            createPostRequest(post);

        const scenario = createReplayScenario(
            "PUT",
            `/posts/${post.id}`,
            () => mockSuccess(post),
        );

        expect(
            await updatePost(
                post.id,
                payload,
                IDEMPOTENCY_KEY,
            ),
        ).toEqual(post);

        expectSuccessfulReplay(
            scenario,
            "PUT",
            payload,
            IDEMPOTENCY_KEY,
        );
    });

    it("replays PATCH record updates with unchanged mutation data", async () => {
        const record =
            createRecord({
                title: "Updated record",
                goalAchieved: true,
            });

        const payload = {
            title: record.title,
            goalAchieved: record.goalAchieved,
        };

        const scenario = createReplayScenario(
            "PATCH",
            `/hobby-records/${record.id}`,
            () => mockSuccess(record),
        );

        expect(
            await updateRecord(
                record.id,
                payload,
                IDEMPOTENCY_KEY,
            ),
        ).toEqual(record);

        expectSuccessfulReplay(
            scenario,
            "PATCH",
            payload,
            IDEMPOTENCY_KEY,
        );
    });

    it("replays DELETE with the same resource and idempotency key", async () => {
        const post = createPost();

        const scenario = createReplayScenario(
            "DELETE",
            `/posts/${post.id}`,
            () => new HttpResponse(
                null,
                { status: 204 },
            ),
        );

        await expect(
            deletePost(
                post.id,
                IDEMPOTENCY_KEY,
            ),
        ).resolves.toBeUndefined();

        expectSuccessfulReplay(
            scenario,
            "DELETE",
            null,
            IDEMPOTENCY_KEY,
        );
    });
});