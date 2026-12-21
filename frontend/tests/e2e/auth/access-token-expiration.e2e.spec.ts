import type {
    Page,
    Response,
} from "@playwright/test";

import { Buffer } from "node:buffer";

import {
    test,
    expect,
    BACKEND_URL,
} from "../fixtures/e2e.fixture";

import {
    loginThroughUi,
    matchesApiResponse,
} from "../fixtures/auth-ui";

test.use({
    serviceWorkers: "block",
});

async function waitForActualExpiration(
    token: string,
): Promise<void> {
    const encoded = token.split(".")[1];

    if (!encoded) {
        throw new Error("JWT payload missing");
    }

    const claims = JSON.parse(
        Buffer.from(
            encoded,
            "base64url",
        ).toString("utf8"),
    );

    expect(
        Number.isInteger(claims.iat),
    ).toBe(true);

    expect(
        Number.isInteger(claims.exp),
    ).toBe(true);

    expect(
        claims.exp - claims.iat,
    ).toBe(60);

    const waitMs = Math.max(
        0,
        claims.exp * 1000 -
            Date.now() +
            1100,
    );

    console.log(
        "Waiting for actual JWT expiration: " +
        waitMs +
        " ms",
    );

    await new Promise<void>(
        resolve => setTimeout(
            resolve,
            waitMs,
        ),
    );

    expect(
        Date.now() >= claims.exp * 1000,
    ).toBe(true);
}

function waitForApi(
    page: Page,

    method: string,

    pathname: string,

    status: number,
): Promise<Response> {
    return page.waitForResponse(
        response =>
            matchesApiResponse(
                response,
                method,
                pathname,
            ) &&
            response.status() === status,
    );
}

async function verifyRequestToken(
    response: Response,

    token: string,
): Promise<void> {
    const authorization =
        await response.request()
            .headerValue("authorization");

    expect(
        authorization === `Bearer ${token}`,
    ).toBe(true);
}

test.describe(
    "Actual access token expiration and automatic refresh",
    () => {
        test(
            "refreshes an expired access token and replays the protected profile request",

            async ({
                page,
                registeredAccount,
            }) => {
                const login =
                    await loginThroughUi(
                        page,
                        registeredAccount,
                    );

                const loginBody =
                    await login.json();

                const originalToken =
                    loginBody.data.accessToken;

                await waitForActualExpiration(
                    originalToken,
                );

                let refreshRequests = 0;

                page.on("request", request => {
                    if (
                        request.method() === "POST" &&
                        new URL(request.url()).pathname ===
                            "/api/auth/refresh"
                    ) {
                        refreshRequests++;
                    }
                });

                const [rejected, refresh, replayed] =
                    await Promise.all([
                        waitForApi(
                            page,
                            "GET",
                            "/api/mypage",
                            401,
                        ),

                        waitForApi(
                            page,
                            "POST",
                            "/api/auth/refresh",
                            200,
                        ),

                        waitForApi(
                            page,
                            "GET",
                            "/api/mypage",
                            200,
                        ),

                        page.locator(
                            'a[href="/mypage"]:visible',
                        ).first().click(),
                    ]);

                await verifyRequestToken(
                    rejected,
                    originalToken,
                );

                const refreshBody =
                    await refresh.json();

                const newToken =
                    refreshBody.data.accessToken;

                expect(
                    typeof newToken === "string" &&
                    newToken.length > 0 &&
                    newToken !== originalToken,
                ).toBe(true);

                await verifyRequestToken(
                    replayed,
                    newToken,
                );

                const profile =
                    await replayed.json();

                expect(profile.data.user.id)
                    .toBe(registeredAccount.id);

                await expect(page)
                    .toHaveURL(/\/mypage$/);

                await expect(
                    page.getByRole("heading", {
                        name: registeredAccount.nickname,
                        exact: true,
                    }),
                ).toBeVisible();

                expect(refreshRequests)
                    .toBe(1);

                console.log("PASS: Actual expired JWT rejected");
                console.log("PASS: Real refresh API");
                console.log("PASS: Original request replay");
                console.log("PASS: Authenticated user preserved");
            },
        );

        test(
            "coalesces concurrent expired-token requests into a single refresh cycle",

            async ({
                page,
                registeredAccount,
            }) => {
                const login =
                    await loginThroughUi(
                        page,
                        registeredAccount,
                    );

                const body =
                    await login.json();

                const originalToken =
                    body.data.accessToken;

                await waitForActualExpiration(
                    originalToken,
                );

                const rejectedPaths = new Set<string>();

                let refreshCalls = 0;

                let releaseGate:
                    () => void = () => {};

                const gate = new Promise<void>(
                    resolve => {
                        releaseGate = resolve;
                    },
                );

                function observe401(
                    response: Response,
                ): void {
                    for (const pathname of [
                        "/api/stamps",
                        "/api/stamps/summary",
                    ]) {
                        if (
                            matchesApiResponse(
                                response,
                                "GET",
                                pathname,
                            ) &&
                            response.status() === 401
                        ) {
                            rejectedPaths.add(
                                pathname,
                            );
                        }
                    }

                    if (rejectedPaths.size === 2) {
                        releaseGate();
                    }
                }

                page.on(
                    "response",
                    observe401,
                );

                const refreshUrl =
                    BACKEND_URL +
                    "/api/auth/refresh";

                await page.route(
                    refreshUrl,

                    async route => {
                        if (
                            route.request().method()
                                === "POST"
                        ) {
                            refreshCalls++;

                            // Keep the real refresh request
                            // pending until both APIs return 401.
                            await gate;
                        }

                        // No mocked response.
                        await route.continue();
                    },
                );

                try {
                    const [
                        first401,
                        second401,
                        refresh,
                        firstReplay,
                        secondReplay,
                    ] = await Promise.all([
                        waitForApi(
                            page,
                            "GET",
                            "/api/stamps",
                            401,
                        ),

                        waitForApi(
                            page,
                            "GET",
                            "/api/stamps/summary",
                            401,
                        ),

                        waitForApi(
                            page,
                            "POST",
                            "/api/auth/refresh",
                            200,
                        ),

                        waitForApi(
                            page,
                            "GET",
                            "/api/stamps",
                            200,
                        ),

                        waitForApi(
                            page,
                            "GET",
                            "/api/stamps/summary",
                            200,
                        ),

                        page.getByRole("link", {
                            name: "스탬프 확인하기",
                            exact: true,
                        }).click(),
                    ]);

                    await verifyRequestToken(
                        first401,
                        originalToken,
                    );

                    await verifyRequestToken(
                        second401,
                        originalToken,
                    );

                    const renewed =
                        await refresh.json();

                    const newToken =
                        renewed.data.accessToken;

                    expect(
                        typeof newToken === "string" &&
                        newToken.length > 0 &&
                        newToken !== originalToken,
                    ).toBe(true);

                    await verifyRequestToken(
                        firstReplay,
                        newToken,
                    );

                    await verifyRequestToken(
                        secondReplay,
                        newToken,
                    );

                    await expect(page)
                        .toHaveURL(/\/stamps$/);

                    await expect(
                        page.getByRole("heading", {
                            name: "나의 스탬프",
                            exact: true,
                        }),
                    ).toBeVisible();

                    expect(rejectedPaths.size)
                        .toBe(2);

                    expect(refreshCalls)
                        .toBe(1);

                    console.log("PASS: Concurrent expired-token API requests");
                    console.log("PASS: Both original requests rejected");
                    console.log("PASS: Single real refresh cycle");
                    console.log("PASS: Both protected API replays");
                    console.log("PASS: Refreshed stamp page rendering");
                } finally {
                    releaseGate();

                    page.off(
                        "response",
                        observe401,
                    );

                    await page.unroute(refreshUrl);
                }
            },
        );
    },
);