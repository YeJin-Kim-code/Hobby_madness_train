import type {
    Page,
    BrowserContext,
} from "@playwright/test";

import {
    test,
    expect,
    createLocalApiContext,
} from "../fixtures/e2e.fixture";

import {
    loginThroughUi,
    expectDashboard,
    matchesApiResponse,
} from "../fixtures/auth-ui";

test.use({
    serviceWorkers: "block",
});

async function openMyPage(
    page: Page,

    nickname: string,
): Promise<void> {
    await page.locator(
        'a[href="/mypage"]:visible',
    ).first().click();

    await expect(page)
        .toHaveURL(/\/mypage$/);

    await expect(
        page.getByRole("heading", {
            name: nickname,
            exact: true,
        }),
    ).toBeVisible();
}

async function getAuthenticationCookie(
    context: BrowserContext,
) {
    const cookies =
        await context.cookies();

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

async function expectNoAuthenticationCookie(
    context: BrowserContext,
): Promise<void> {
    await expect.poll(async () => {
        const cookies =
            await context.cookies();

        return cookies.some(
            cookie =>
                cookie.httpOnly &&
                cookie.value.length > 0,
        );
    }).toBe(false);
}

async function logoutThroughUi(
    page: Page,
): Promise<void> {
    const [response] = await Promise.all([
        page.waitForResponse(
            candidate =>
                matchesApiResponse(
                    candidate,
                    "POST",
                    "/api/auth/logout",
                ),
        ),

        page.getByRole("button", {
            name: "로그아웃",
            exact: true,
        }).first().click(),
    ]);

    expect(response.status())
        .toBe(200);

    await expect(
        page.getByRole("button", {
            name: "로그아웃",
            exact: true,
        }),
    ).toHaveCount(0);
}

async function markCurrentDocument(
    page: Page,
): Promise<void> {
    await page.evaluate(() => {
        document.documentElement.dataset
            .e2eDocumentMarker =
                "original-document";
    });
}

async function verifyOriginalDocument(
    page: Page,
): Promise<void> {
    await expect(
        page.locator("html"),
    ).toHaveAttribute(
        "data-e2e-document-marker",
        "original-document",
    );
}

test.describe(
    "Real logout and browser multi-tab synchronization",

    () => {
        test(
            "logs out through the UI and rejects reuse of the revoked refresh token",

            async ({
                page,
                context,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openMyPage(
                    page,
                    registeredAccount.nickname,
                );

                const originalCookie =
                    await getAuthenticationCookie(
                        context,
                    );

                await logoutThroughUi(page);

                await expectNoAuthenticationCookie(
                    context,
                );

                // Try only the revoked synthetic test token.
                const isolatedApi =
                    await createLocalApiContext();

                try {
                    const replay =
                        await isolatedApi.post(
                            "/api/auth/refresh",
                            {
                                headers: {
                                    Cookie:
                                        originalCookie.name +
                                        "=" +
                                        originalCookie.value,
                                },

                                data: {},

                                maxRedirects: 0,
                            },
                        );

                    expect([
                        401,
                        403,
                    ]).toContain(
                        replay.status(),
                    );

                    const body =
                        await replay.json();

                    expect(body.data?.accessToken)
                        .toBeUndefined();

                    console.log("PASS: Revoked refresh token rejected");
                } finally {
                    await isolatedApi.dispose();
                }

                await page.goto(
                    "/dashboard",
                );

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

                console.log("PASS: Real logout API");
                console.log("PASS: Authentication cookie removal");
                console.log("PASS: Server-side session invalidation");
                console.log("PASS: Protected access rejection");
            },
        );

        test(
            "propagates logout to another authenticated tab without reloading it",

            async ({
                page,
                context,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openMyPage(
                    page,
                    registeredAccount.nickname,
                );

                const secondTab =
                    await context.newPage();

                try {
                    await secondTab.goto(
                        "/dashboard",
                    );

                    await expectDashboard(
                        secondTab,
                    );

                    await markCurrentDocument(
                        secondTab,
                    );

                    let secondTabLogoutRequests = 0;

                    secondTab.on("request", request => {
                        if (
                            request.method() === "POST" &&
                            new URL(
                                request.url(),
                            ).pathname ===
                                "/api/auth/logout"
                        ) {
                            secondTabLogoutRequests++;
                        }
                    });

                    await logoutThroughUi(page);

                    await expect(secondTab)
                        .toHaveURL(/\/login$/);

                    await expect(
                        secondTab.getByRole(
                            "heading",
                            {
                                name: "로그인",
                                exact: true,
                            },
                        ),
                    ).toBeVisible();

                    await expect(
                        secondTab.getByRole(
                            "heading",
                            {
                                name: /안녕하세요/,
                            },
                        ),
                    ).toHaveCount(0);

                    await verifyOriginalDocument(
                        secondTab,
                    );

                    expect(
                        secondTabLogoutRequests,
                    ).toBe(0);

                    await expectNoAuthenticationCookie(
                        context,
                    );

                    console.log("PASS: Both tabs initially authenticated");
                    console.log("PASS: Real multi-tab logout propagation");
                    console.log("PASS: Secondary protected route rejection");
                    console.log("PASS: Secondary document not reloaded");
                    console.log("PASS: Duplicate logout request prevention");
                    console.log("PASS: Shared authentication cookie removal");
                } finally {
                    await secondTab.close();
                }
            },
        );

        test(
            "restores authentication in another open tab after a login event",

            async ({
                page,
                context,
                registeredAccount,
            }) => {
                const secondTab =
                    await context.newPage();

                try {
                    await secondTab.goto("/");

                    await expect(
                        secondTab.getByRole(
                            "link",
                            {
                                name: "로그인",
                                exact: true,
                            },
                        ).first(),
                    ).toBeVisible();

                    await markCurrentDocument(
                        secondTab,
                    );

                    const [refresh, profile] =
                        await Promise.all([
                            secondTab.waitForResponse(
                                response =>
                                    matchesApiResponse(
                                        response,
                                        "POST",
                                        "/api/auth/refresh",
                                    ) &&
                                    response.status() === 200,
                            ),

                            secondTab.waitForResponse(
                                response =>
                                    matchesApiResponse(
                                        response,
                                        "GET",
                                        "/api/mypage",
                                    ) &&
                                    response.status() === 200,
                            ),

                            loginThroughUi(
                                page,
                                registeredAccount,
                            ),
                        ]);

                    expect(refresh.status())
                        .toBe(200);

                    const restoredProfile =
                        await profile.json();

                    expect(
                        restoredProfile.data.user.id,
                    ).toBe(
                        registeredAccount.id,
                    );

                    expect(
                        restoredProfile.data.user.email,
                    ).toBe(
                        registeredAccount.email,
                    );

                    await expect(
                        secondTab.getByRole(
                            "link",
                            {
                                name: "대시보드",
                                exact: true,
                            },
                        ).first(),
                    ).toBeVisible();

                    await verifyOriginalDocument(
                        secondTab,
                    );

                    const [dashboard] =
                        await Promise.all([
                            secondTab.waitForResponse(
                                response =>
                                    matchesApiResponse(
                                        response,
                                        "GET",
                                        "/api/dashboard",
                                    ) &&
                                    response.status() === 200,
                            ),

                            secondTab.getByRole(
                                "link",
                                {
                                    name: "대시보드",
                                    exact: true,
                                },
                            ).first().click(),
                        ]);

                    expect(dashboard.status())
                        .toBe(200);

                    await expectDashboard(
                        secondTab,
                    );

                    await verifyOriginalDocument(
                        secondTab,
                    );

                    console.log("PASS: Real multi-tab login propagation");
                    console.log("PASS: Secondary real session restoration");
                    console.log("PASS: Matching authenticated user identity");
                    console.log("PASS: Secondary authenticated dashboard");
                    console.log("PASS: No secondary document reload");
                } finally {
                    await secondTab.close();
                }
            },
        );
    },
);