import type {
    Page,
    Response,
} from "@playwright/test";

import {
    expect,
    BACKEND_URL,
} from "./e2e.fixture";

import type {
    E2EAccount,
} from "./e2e.fixture";

export function matchesApiResponse(
    response: Response,
    method: string,
    pathname: string,
): boolean {
    const url = new URL(response.url());

    return (
        url.origin === BACKEND_URL &&
        url.pathname.replace(/\/$/, "") === pathname &&
        response.request().method() === method
    );
}

export async function openSignupPage(
    page: Page,
): Promise<void> {
    await page.goto("/signup");

    await expect(
        page.getByRole("heading", {
            name: "회원가입",
            exact: true,
        }),
    ).toBeVisible();
}

export async function fillSignupForm(
    page: Page,
    account: E2EAccount,

    confirmation: string = account.password,
): Promise<void> {
    await page.locator("#nickname")
        .fill(account.nickname);

    await page.locator("#signup-email")
        .fill(account.email);

    await page.locator("#signup-password")
        .fill(account.password);

    await page.locator("#password-confirm")
        .fill(confirmation);
}

export async function submitSuccessfulSignup(
    page: Page,
): Promise<Response> {
    const dialogResult = page
        .waitForEvent("dialog")
        .then(async dialog => {
            const message = dialog.message();

            await dialog.accept();

            return message;
        });

    const [response, message] =
        await Promise.all([
            page.waitForResponse(response =>
                matchesApiResponse(
                    response,
                    "POST",
                    "/api/auth/signup",
                ),
            ),

            dialogResult,

            page.locator("form")
                .getByRole("button", {
                    name: "회원가입",
                    exact: true,
                })
                .click(),
        ]);

    expect(response.status()).toBe(201);

    expect(message)
        .toBe("회원가입이 완료되었습니다.");

    await expect(page)
        .toHaveURL(/\/login$/);

    await expect(
        page.getByRole("heading", {
            name: "로그인",
            exact: true,
        }),
    ).toBeVisible();

    return response;
}

export async function openLoginPage(
    page: Page,
): Promise<void> {
    await page.goto("/login");

    await expect(
        page.getByRole("heading", {
            name: "로그인",
            exact: true,
        }),
    ).toBeVisible();
}

export async function fillLoginForm(
    page: Page,

    account: Pick<
        E2EAccount,
        "email" | "password"
    >,
): Promise<void> {
    await page.locator("#email")
        .fill(account.email);

    await page.locator("#password")
        .fill(account.password);
}

export async function submitLogin(
    page: Page,
): Promise<Response> {
    const [response] = await Promise.all([
        page.waitForResponse(response =>
            matchesApiResponse(
                response,
                "POST",
                "/api/auth/login",
            ),
        ),

        page.locator("form")
            .getByRole("button", {
                name: "로그인",
                exact: true,
            })
            .click(),
    ]);

    return response;
}

export async function expectDashboard(
    page: Page,
): Promise<void> {
    await expect(page)
        .toHaveURL(/\/dashboard$/);

    await expect(
        page.getByRole("heading", {
            name: /안녕하세요/,
        }),
    ).toBeVisible();
}

export async function loginThroughUi(
    page: Page,

    account: Pick<
        E2EAccount,
        "email" | "password"
    >,
): Promise<Response> {
    await openLoginPage(page);

    await fillLoginForm(
        page,
        account,
    );

    const response =
        await submitLogin(page);

    expect(response.status()).toBe(200);

    await expectDashboard(page);

    return response;
}