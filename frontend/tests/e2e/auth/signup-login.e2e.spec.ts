import {
    test,
    expect,
} from "../fixtures/e2e.fixture";

import {
    openSignupPage,
    fillSignupForm,
    submitSuccessfulSignup,
    openLoginPage,
    fillLoginForm,
    submitLogin,
    expectDashboard,
    matchesApiResponse,
} from "../fixtures/auth-ui";

test.describe(
    "Real signup and login E2E",
    () => {
        test(
            "registers through the real UI and accesses the authenticated dashboard",

            async ({
                page,
                context,
                newAccount,
            }) => {
                await openSignupPage(page);

                await fillSignupForm(
                    page,
                    newAccount,
                );

                const signupResponse =
                    await submitSuccessfulSignup(page);

                expect(
                    signupResponse.request()
                        .postDataJSON(),
                ).toEqual({
                    email: newAccount.email,
                    password: newAccount.password,
                    nickname: newAccount.nickname,
                });

                const signupBody =
                    await signupResponse.json();

                expect(signupBody.data.id)
                    .toBeGreaterThan(0);

                expect(signupBody.data.email)
                    .toBe(newAccount.email);

                expect(signupBody.data.nickname)
                    .toBe(newAccount.nickname);

                expect(signupBody.data.password)
                    .toBeUndefined();

                const beforeLoginCookies =
                    await context.cookies();

                expect(
                    beforeLoginCookies.some(
                        cookie =>
                            cookie.httpOnly &&
                            cookie.value.length > 0,
                    ),
                ).toBe(false);

                await fillLoginForm(
                    page,
                    newAccount,
                );

                const dashboardPromise =
                    page.waitForResponse(
                        response =>
                            matchesApiResponse(
                                response,
                                "GET",
                                "/api/dashboard",
                            ),
                    );

                const loginResponse =
                    await submitLogin(page);

                expect(loginResponse.status())
                    .toBe(200);

                const loginBody =
                    await loginResponse.json();

                expect(loginBody.data.user.id)
                    .toBe(signupBody.data.id);

                expect(loginBody.data.user.email)
                    .toBe(newAccount.email);

                expect(loginBody.data.user.nickname)
                    .toBe(newAccount.nickname);

                expect(
                    typeof loginBody.data.accessToken,
                ).toBe("string");

                expect(
                    loginBody.data.accessToken.length,
                ).toBeGreaterThan(0);

                const dashboard =
                    await dashboardPromise;

                expect(dashboard.status())
                    .toBe(200);

                expect(
                    await dashboard.request()
                        .headerValue("authorization"),

                ).toBe(
                    "Bearer " +
                    loginBody.data.accessToken,
                );

                await expectDashboard(page);

                const cookies =
                    await context.cookies();

                expect(
                    cookies.some(cookie =>
                        cookie.httpOnly &&
                        cookie.value.length > 0,
                    ),
                ).toBe(true);

                const tokenPersisted =
                    await page.evaluate(token => {
                        const storages = [
                            localStorage,
                            sessionStorage,
                        ];

                        return storages.some(
                            storage =>
                                Object.values(
                                    storage,
                                ).some(value =>
                                    typeof value ===
                                        "string" &&
                                    value.includes(token),
                                ),
                        );
                    }, loginBody.data.accessToken);

                expect(tokenPersisted)
                    .toBe(false);

                console.log("PASS: Real UI signup");
                console.log("PASS: Real signup data persistence");
                console.log("PASS: Real UI login");
                console.log("PASS: Authenticated dashboard");
                console.log("PASS: HttpOnly authentication cookie");
                console.log("PASS: Access token storage prevention");
            },
        );

        test(
            "blocks mismatched signup passwords and succeeds after correction",

            async ({
                page,
                newAccount,
            }) => {
                let signupRequests = 0;

                page.on("request", request => {
                    const url = new URL(
                        request.url(),
                    );

                    if (
                        request.method() === "POST" &&
                        url.pathname ===
                            "/api/auth/signup"
                    ) {
                        signupRequests++;
                    }
                });

                await openSignupPage(page);

                await fillSignupForm(
                    page,
                    newAccount,
                    newAccount.password + "-wrong",
                );

                await page.locator("form")
                    .getByRole("button", {
                        name: "회원가입",
                        exact: true,
                    })
                    .click();

                await expect(
                    page.getByText(
                        "비밀번호가 일치하지 않습니다.",
                        {
                            exact: true,
                        },
                    ),
                ).toBeVisible();

                await expect(page)
                    .toHaveURL(/\/signup$/);

                expect(signupRequests)
                    .toBe(0);

                await page.locator(
                    "#password-confirm",
                ).fill(newAccount.password);

                const signup =
                    await submitSuccessfulSignup(page);

                expect(signup.status())
                    .toBe(201);

                expect(signupRequests)
                    .toBe(1);

                console.log("PASS: Password confirmation validation");
                console.log("PASS: Invalid signup request prevention");
                console.log("PASS: Corrected signup recovery");
            },
        );

        test(
            "rejects incorrect login credentials and recovers with the correct password",

            async ({
                page,
                context,
                registeredAccount,
            }) => {
                await openLoginPage(page);

                await fillLoginForm(
                    page,
                    {
                        email:
                            registeredAccount.email,

                        password:
                            registeredAccount.password +
                            "-wrong",
                    },
                );

                const failed =
                    await submitLogin(page);

                expect(failed.status())
                    .toBe(401);

                await expect(
                    page.getByRole("alert"),
                ).toHaveText(
                    "이메일 또는 비밀번호가 올바르지 않습니다.",
                );

                await expect(page)
                    .toHaveURL(/\/login$/);

                const failedCookies =
                    await context.cookies();

                expect(
                    failedCookies.some(
                        cookie =>
                            cookie.httpOnly &&
                            cookie.value.length > 0,
                    ),
                ).toBe(false);

                await fillLoginForm(
                    page,
                    registeredAccount,
                );

                const success =
                    await submitLogin(page);

                expect(success.status())
                    .toBe(200);

                const body =
                    await success.json();

                expect(body.data.user.id)
                    .toBe(registeredAccount.id);

                await expectDashboard(page);

                await expect(
                    page.getByRole("alert"),
                ).toHaveCount(0);

                console.log("PASS: Incorrect credential rejection");
                console.log("PASS: Failed login cookie prevention");
                console.log("PASS: Correct credential recovery");
            },
        );
    },
);