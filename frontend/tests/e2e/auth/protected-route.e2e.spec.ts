import type {
    Page,
} from "@playwright/test";

import {
    test,
    expect,
    FRONTEND_URL,
    BACKEND_URL,
} from "../fixtures/e2e.fixture";

import {
    fillLoginForm,
    submitLogin,
    matchesApiResponse,
} from "../fixtures/auth-ui";

test.use({
    serviceWorkers: "block",
});

const protectedRoutes = [
    "/dashboard",
    "/hobbies",
    "/records",
    "/stamps",
    "/posts",
    "/posts/write",
    "/posts/1/edit",
    "/posts/1/comments",
    "/ai",
    "/mypage",
] as const;

async function expectLoginPage(
    page: Page,
): Promise<void> {
    await expect(page)
        .toHaveURL(/\/login$/);

    await expect(
        page.getByRole(
            "heading",
            {
                name: "로그인",
                exact: true,
            },
        ),
    ).toBeVisible();
}

function observeProtectedRequests(
    page: Page,
): string[] {
    const requests: string[] = [];

    page.on("request", request => {
        const url = new URL(
            request.url(),
        );

        if (
            url.origin === BACKEND_URL &&
            url.pathname.startsWith("/api/") &&
            !url.pathname.startsWith("/api/auth/")
        ) {
            requests.push(
                request.method() +
                " " +
                url.pathname,
            );
        }
    });

    return requests;
}

test.describe(
    "Real protected route access control",

    () => {
        test.describe.configure({
            timeout: 60000,
        });

        test(
            "blocks unauthenticated access to all ten registered protected routes",

            async ({
                page,
                context,
            }) => {
                const protectedRequests =
                    observeProtectedRequests(
                        page,
                    );

                expect(protectedRoutes.length)
                    .toBe(10);

                for (const pathname of protectedRoutes) {
                    await test.step(
                        `Reject ${pathname}`,

                        async () => {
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

                                    page.goto(
                                        pathname,

                                        {
                                            waitUntil:
                                                "domcontentloaded",
                                        },
                                    ),
                                ]);

                            expect(refresh.status())
                                .toBe(401);

                            await expectLoginPage(
                                page,
                            );

                            expect(
                                protectedRequests.length,
                            ).toBe(0);

                            console.log(
                                "PASS: Unauthenticated access rejected: " +
                                pathname,
                            );
                        },
                    );
                }

                const cookies =
                    await context.cookies();

                expect(
                    cookies.some(cookie =>
                        cookie.httpOnly &&
                        cookie.value.length > 0,
                    ),
                ).toBe(false);

                expect(protectedRequests)
                    .toEqual([]);

                console.log("PASS: All ten protected routes");
                console.log("PASS: Protected API execution prevented");
                console.log("PASS: Authentication cookie not issued");
            },
        );

        test(
            "hides protected content while actual session restoration remains pending",

            async ({
                page,
            }) => {
                const protectedRequests =
                    observeProtectedRequests(
                        page,
                    );

                let releaseGate:
                    () => void = () => {};

                const gate = new Promise<void>(
                    resolve => {
                        releaseGate = resolve;
                    },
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
                            // Delay only the real request.
                            // No synthetic response is supplied.
                            await gate;
                        }

                        await route.continue();
                    },
                );

                try {
                    await Promise.all([
                        page.waitForRequest(
                            request =>
                                request.method()
                                    === "POST" &&
                                request.url()
                                    === refreshUrl,
                        ),

                        page.goto(
                            "/dashboard",

                            {
                                waitUntil:
                                    "domcontentloaded",
                            },
                        ),
                    ]);

                    await expect(
                        page.getByRole("status"),
                    ).toContainText(
                        "인증 상태를 확인하고 있습니다.",
                    );

                    await expect(
                        page.getByRole("heading", {
                            name: /안녕하세요/,
                        }),
                    ).toHaveCount(0);

                    await expect(
                        page.getByRole(
                            "heading",
                            {
                                name: "로그인",
                                exact: true,
                            },
                        ),
                    ).toHaveCount(0);

                    expect(protectedRequests)
                        .toEqual([]);

                    const refreshPromise =
                        page.waitForResponse(
                            response =>
                                matchesApiResponse(
                                    response,
                                    "POST",
                                    "/api/auth/refresh",
                                ),
                        );

                    releaseGate();

                    const refresh =
                        await refreshPromise;

                    expect(refresh.status())
                        .toBe(401);

                    await expectLoginPage(page);

                    expect(protectedRequests)
                        .toEqual([]);

                    console.log("PASS: Authentication loading state");
                    console.log("PASS: Protected content hidden");
                    console.log("PASS: No premature login redirect");
                    console.log("PASS: Protected requests prevented");
                    console.log("PASS: Redirect after real refresh rejection");
                } finally {
                    releaseGate();

                    await page.unroute(
                        refreshUrl,
                    );
                }
            },
        );

        test(
            "restores the original protected destination after successful UI login",

            async ({
                page,
                registeredAccount,
            }) => {
                const destination =
                    "/records?sort=latest#record-list";

                const protectedRequests =
                    observeProtectedRequests(
                        page,
                    );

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

                        page.goto(
                            destination,
                            {
                                waitUntil:
                                    "domcontentloaded",
                            },
                        ),
                    ]);

                expect(refresh.status())
                    .toBe(401);

                await expectLoginPage(page);

                expect(protectedRequests)
                    .toEqual([]);

                // Do not navigate to /login again,
                // because the original location state
                // must remain intact.
                await fillLoginForm(
                    page,
                    registeredAccount,
                );

                const recordsPromise =
                    page.waitForResponse(
                        response =>
                            matchesApiResponse(
                                response,
                                "GET",
                                "/api/hobby-records",
                            ),
                    );

                const login =
                    await submitLogin(page);

                expect(login.status())
                    .toBe(200);

                const loginBody =
                    await login.json();

                expect(loginBody.data.user.id)
                    .toBe(registeredAccount.id);

                const records =
                    await recordsPromise;

                expect(records.status())
                    .toBe(200);

                const authorization =
                    await records.request()
                        .headerValue("authorization");

                expect(
                    authorization ===
                        "Bearer " +
                        loginBody.data.accessToken,
                ).toBe(true);

                await expect(page)
                    .toHaveURL(
                        FRONTEND_URL + destination,
                    );

                await expect(
                    page.getByRole("heading", {
                        name: "취미 기록",
                        exact: true,
                    }),
                ).toBeVisible();

                await expect(
                    page.getByRole("heading", {
                        name: "최근 기록",
                        exact: true,
                    }),
                ).toBeVisible();

                console.log("PASS: Original protected destination restored");
                console.log("PASS: Query string preserved");
                console.log("PASS: URL hash preserved");
                console.log("PASS: Actual authenticated identity");
                console.log("PASS: Authorized protected API execution");
                console.log("PASS: Real protected page rendering");
            },
        );
    },
);