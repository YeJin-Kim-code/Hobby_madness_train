import type {
    Page,
    BrowserContext,
} from "@playwright/test";

import {
    test,
    expect,
} from "../fixtures/e2e.fixture";

import type {
    RegisteredE2EAccount,
} from "../fixtures/e2e.fixture";

import {
    loginThroughUi,
    expectDashboard,
    matchesApiResponse,
} from "../fixtures/auth-ui";

test.use({
    serviceWorkers: "block",
});

async function getSessionCookie(
    context: BrowserContext,
) {
    const cookies = await context.cookies();

    const cookie = cookies.find(
        candidate =>
            candidate.httpOnly &&
            candidate.value.length > 0,
    );

    expect(Boolean(cookie))
        .toBe(true);

    if (!cookie) {
        throw new Error(
            "Authentication cookie missing",
        );
    }

    return cookie;
}

async function verifyMemoryTokenPolicy(
    page: Page,

    token: string,
): Promise<void> {
    const persisted = await page.evaluate(value => {
        return [
            localStorage,
            sessionStorage,
        ].some(storage =>
            Object.values(storage).some(
                entry =>
                    typeof entry === "string" &&
                    entry.includes(value),
            ),
        );
    }, token);

    expect(persisted)
        .toBe(false);
}

async function reloadDashboardAndVerifySession(
    page: Page,

    account: RegisteredE2EAccount,
): Promise<string> {
    let refreshRequests = 0;

    const countRefresh = (
        request: import(
            "@playwright/test"
        ).Request,
    ) => {
        const url = new URL(request.url());

        if (
            request.method() === "POST" &&
            url.pathname === "/api/auth/refresh"
        ) {
            refreshRequests++;
        }
    };

    page.on("request", countRefresh);

    try {
        const [refresh, profile, dashboard] =
            await Promise.all([
                page.waitForResponse(
                    response =>
                        matchesApiResponse(
                            response,
                            "POST",
                            "/api/auth/refresh",
                        ),
                ),

                page.waitForResponse(
                    response =>
                        matchesApiResponse(
                            response,
                            "GET",
                            "/api/mypage",
                        ),
                ),

                page.waitForResponse(
                    response =>
                        matchesApiResponse(
                            response,
                            "GET",
                            "/api/dashboard",
                        ),
                ),

                page.reload({
                    waitUntil: "domcontentloaded",
                }),
            ]);

        expect(refresh.status())
            .toBe(200);

        expect(profile.status())
            .toBe(200);

        expect(dashboard.status())
            .toBe(200);

        const refreshBody =
            await refresh.json();

        const profileBody =
            await profile.json();

        const token =
            refreshBody.data.accessToken;

        expect(typeof token)
            .toBe("string");

        expect(token.length)
            .toBeGreaterThan(0);

        expect(profileBody.data.user.id)
            .toBe(account.id);

        expect(profileBody.data.user.email)
            .toBe(account.email);

        expect(profileBody.data.user.nickname)
            .toBe(account.nickname);

        const profileAuthorization =
            await profile.request()
                .headerValue("authorization");

        const dashboardAuthorization =
            await dashboard.request()
                .headerValue("authorization");

        expect(
            profileAuthorization ===
                `Bearer ${token}`,
        ).toBe(true);

        expect(
            dashboardAuthorization ===
                `Bearer ${token}`,
        ).toBe(true);

        await expectDashboard(page);

        expect(refreshRequests)
            .toBe(1);

        await verifyMemoryTokenPolicy(
            page,
            token,
        );

        return token;
    } finally {
        page.off(
            "request",
            countRefresh,
        );
    }
}

test.describe(
    "Real session restoration after browser reload",
    () => {
        test(
            "restores the authenticated session across consecutive dashboard reloads",

            async ({
                page,
                context,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const initialCookie =
                    await getSessionCookie(context);

                await reloadDashboardAndVerifySession(
                    page,
                    registeredAccount,
                );

                const firstCookie =
                    await getSessionCookie(context);

                expect(firstCookie.name)
                    .toBe(initialCookie.name);

                expect(
                    firstCookie.value !==
                        initialCookie.value,
                ).toBe(true);

                await reloadDashboardAndVerifySession(
                    page,
                    registeredAccount,
                );

                const secondCookie =
                    await getSessionCookie(context);

                expect(secondCookie.name)
                    .toBe(firstCookie.name);

                expect(
                    secondCookie.value !==
                        firstCookie.value,
                ).toBe(true);

                console.log("PASS: First dashboard reload");
                console.log("PASS: Second dashboard reload");
                console.log("PASS: Actual refresh cookie rotation");
                console.log("PASS: Refreshed access token usage");
                console.log("PASS: Restored user identity");
                console.log("PASS: Single refresh per reload");
            },
        );

        test(
            "preserves the protected MyPage destination and removes legacy authentication storage",

            async ({
                page,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await page.goto(
                    "/mypage?view=profile#profile",
                );

                await expect(
                    page.getByRole("heading", {
                        name: registeredAccount.nickname,
                        exact: true,
                    }),
                ).toBeVisible();

                await page.evaluate(() => {
                    localStorage.setItem(
                        "token",
                        "synthetic-stale-token",
                    );

                    localStorage.setItem(
                        "user",
                        JSON.stringify({
                            id: 999999,
                            nickname: "Wrong user",
                        }),
                    );

                    localStorage.setItem(
                        "e2e-unrelated-setting",
                        "preserve-me",
                    );
                });

                const targetUrl = page.url();

                const [refresh, profile] =
                    await Promise.all([
                        page.waitForResponse(
                            response =>
                                matchesApiResponse(
                                    response,
                                    "POST",
                                    "/api/auth/refresh",
                                ),
                        ),

                        page.waitForResponse(
                            response =>
                                matchesApiResponse(
                                    response,
                                    "GET",
                                    "/api/mypage",
                                ),
                        ),

                        page.reload({
                            waitUntil: "domcontentloaded",
                        }),
                    ]);

                expect(refresh.status())
                    .toBe(200);

                expect(profile.status())
                    .toBe(200);

                const body =
                    await profile.json();

                expect(body.data.user.id)
                    .toBe(registeredAccount.id);

                await expect(page)
                    .toHaveURL(targetUrl);

                await expect(
                    page.getByRole("heading", {
                        name: registeredAccount.nickname,
                        exact: true,
                    }),
                ).toBeVisible();

                await expect(
                    page.getByText(
                        registeredAccount.email,
                        {
                            exact: true,
                        },
                    ),
                ).toBeVisible();

                const storage =
                    await page.evaluate(() => ({
                        legacyToken:
                            localStorage.getItem("token"),

                        legacyUser:
                            localStorage.getItem("user"),

                        unrelated:
                            localStorage.getItem(
                                "e2e-unrelated-setting",
                            ),
                    }));

                expect(storage.legacyToken)
                    .toBeNull();

                expect(storage.legacyUser)
                    .toBeNull();

                expect(storage.unrelated)
                    .toBe("preserve-me");

                console.log("PASS: Protected MyPage reload");
                console.log("PASS: Query and hash preservation");
                console.log("PASS: Original account identity");
                console.log("PASS: Legacy token removal");
                console.log("PASS: Legacy user removal");
                console.log("PASS: Unrelated storage preservation");
            },
        );

        test(
            "rejects session restoration when the authentication cookie is missing",

            async ({
                page,
                context,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await getSessionCookie(context);

                // Clear only this isolated test browser context.
                await context.clearCookies();

                const [refresh] =
                    await Promise.all([
                        page.waitForResponse(
                            response =>
                                matchesApiResponse(
                                    response,
                                    "POST",
                                    "/api/auth/refresh",
                                ),
                        ),

                        page.reload({
                            waitUntil: "domcontentloaded",
                        }),
                    ]);

                expect(refresh.status())
                    .toBe(401);

                await expect(page)
                    .toHaveURL(/\/login$/);

                await expect(
                    page.getByRole("heading", {
                        name: "로그인",
                        exact: true,
                    }),
                ).toBeVisible();

                await expect(
                    page.getByRole("heading", {
                        name: /안녕하세요/,
                    }),
                ).toHaveCount(0);

                const cookies =
                    await context.cookies();

                expect(
                    cookies.some(cookie =>
                        cookie.httpOnly &&
                        cookie.value.length > 0,
                    ),
                ).toBe(false);

                console.log("PASS: Missing cookie refresh rejection");
                console.log("PASS: Authentication restoration failure");
                console.log("PASS: Protected dashboard access prevention");
                console.log("PASS: Login redirect after failed restoration");
            },
        );
    },
);