import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    cleanup,
    screen,
    waitFor,
} from "@testing-library/react";

import {
    Route,
    Routes,
    useLocation,
} from "react-router-dom";

import { http } from "msw";

import LoginPage from "../../../src/pages/LoginPage";
import SignupPage from "../../../src/pages/SignupPage";

import {
    ProtectedRoute,
} from "../../../src/auth/ProtectedRoute";

import {
    getAuthState,
} from "../../../src/auth/authStore";

import {
    getAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    closeAuthChannel,
} from "../../../src/auth/authChannel";

import {
    renderWithProviders,
} from "../../helpers/render-with-providers";

import {
    installAuthBrowserSync,
} from "../../helpers/auth-browser-sync.helper";

import {
    createUser,
    createLoginRequest,
    createSignupRequest,
    createLoginResponse,
    createSignupResponse,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
} from "../../fixtures/api";

import {
    mockJson,
    mockApiError,
    mockNetworkError,
} from "../../mocks/responses";

import {
    mockServer,
} from "../../mocks/server";

const LOGIN_URL = apiUrl("/auth/login");
const SIGNUP_URL = apiUrl("/auth/signup");

const fixtureUser = createUser();

const loginCredentials =
    createLoginRequest(fixtureUser);

const signupCredentials =
    createSignupRequest(fixtureUser);

const SIGNUP_FALLBACK =
    "회원가입에 실패했습니다.";

const PRIVATE_ERROR =
    "synthetic internal database error details";

type TestUser =
    ReturnType<typeof renderWithProviders>["user"];

function LocationProbe() {
    const location = useLocation();

    return (
        <div data-testid="current-path">
            {location.pathname}
        </div>
    );
}

function AuthFormRoutes() {
    return (
        <>
            <LocationProbe />

            <Routes>
                <Route
                    path="/login"
                    element={<LoginPage />}
                />

                <Route
                    path="/signup"
                    element={<SignupPage />}
                />

                <Route element={<ProtectedRoute />}>
                    <Route
                        path="/dashboard"
                        element={<h1>Test Dashboard</h1>}
                    />
                </Route>
            </Routes>
        </>
    );
}

function renderForm(
    path: "/login" | "/signup",
) {
    return renderWithProviders(
        <AuthFormRoutes />,
        {
            initialEntries: [path],
        },
    );
}

function expectPath(path: string) {
    expect(
        screen.getByTestId("current-path"),
    ).toHaveTextContent(path);
}

function expectUnauthenticated() {
    expect(
        getAuthState().status,
    ).toBe("unauthenticated");

    expect(
        getAccessToken(),
    ).toBeNull();
}

function createGate() {
    let release!: () => void;

    const promise = new Promise<void>(
        resolve => {
            release = resolve;
        },
    );

    return {
        promise,
        release,
    };
}

function loginButton() {
    return screen.getByRole("button", {
        name: /^로그인$/,
    });
}

function signupButton() {
    return screen.getByRole("button", {
        name: /^회원가입$/,
    });
}

async function fillLogin(
    user: TestUser,
    values: {
        email?: string;
        password?: string;
    } = loginCredentials,
) {
    if (values.email) {
        await user.type(
            screen.getByLabelText(/^이메일$/),
            values.email,
        );
    }

    if (values.password) {
        await user.type(
            screen.getByLabelText(/^비밀번호$/),
            values.password,
        );
    }
}

async function fillSignup(
    user: TestUser,
    values: {
        nickname?: string;
        email?: string;
        password?: string;
        passwordConfirm?: string;
    } = {
        ...signupCredentials,
        passwordConfirm:
            signupCredentials.password,
    },
) {
    const fields = [
        ["닉네임", values.nickname],
        ["이메일", values.email],
        ["비밀번호", values.password],
        ["비밀번호 확인", values.passwordConfirm],
    ] as const;

    for (const [label, value] of fields) {
        if (value) {
            await user.type(
                screen.getByLabelText(
                    new RegExp(`^${label}$`),
                ),
                value,
            );
        }
    }
}

describe("Authentication forms", () => {
    let browserSync:
        ReturnType<typeof installAuthBrowserSync>;

    beforeEach(() => {
        browserSync = installAuthBrowserSync();

        vi.spyOn(
            window,
            "alert",
        ).mockImplementation(() => {});
    });

    afterEach(() => {
        try {
            cleanup();
            closeAuthChannel();
        } finally {
            browserSync.restore();
            vi.restoreAllMocks();
        }
    });

    describe("Login form validation", () => {
        const invalidCases = [
            {
                name: "missing email",
                email: "",
                password:
                    loginCredentials.password,
                invalidField: "이메일",
            },
            {
                name: "missing password",
                email:
                    loginCredentials.email,
                password: "",
                invalidField: "비밀번호",
            },
            {
                name: "malformed email",
                email: "invalid-email",
                password:
                    loginCredentials.password,
                invalidField: "이메일",
            },
        ];

        it.each(invalidCases)(
            "blocks $name before making an API request",
            async ({
                email,
                password,
                invalidField,
            }) => {
                let calls = 0;

                mockServer.use(
                    http.post(LOGIN_URL, () => {
                        calls += 1;

                        return mockJson(
                            createLoginResponse(),
                        );
                    }),
                );

                const view = renderForm("/login");

                await fillLogin(view.user, {
                    email,
                    password,
                });

                expect(
                    screen.getByLabelText(
                        new RegExp(
                            `^${invalidField}$`,
                        ),
                    ),
                ).toBeInvalid();

                await view.user.click(
                    loginButton(),
                );

                expect(calls).toBe(0);

                expect(
                    loginButton(),
                ).toBeEnabled();

                expectPath("/login");
                expectUnauthenticated();
            },
        );
    });

    describe("Login success and loading", () => {
        it(
            "submits exact credentials once and authenticates after completion",
            async () => {
                const gate = createGate();

                let calls = 0;

                const payloads: unknown[] = [];

                mockServer.use(
                    http.post(
                        LOGIN_URL,
                        async ({ request }) => {
                            calls += 1;

                            payloads.push(
                                await request.json(),
                            );

                            await gate.promise;

                            return mockJson(
                                createLoginResponse(
                                    fixtureUser,
                                ),
                            );
                        },
                    ),
                );

                try {
                    const view = renderForm(
                        "/login",
                    );

                    await fillLogin(view.user);

                    await view.user.click(
                        loginButton(),
                    );

                    await waitFor(() => {
                        expect(calls).toBe(1);
                    });

                    const pendingButton =
                        screen.getByRole(
                            "button",
                            {
                                name: "로그인 중...",
                            },
                        );

                    expect(
                        pendingButton,
                    ).toBeDisabled();

                    expectUnauthenticated();

                    expectPath("/login");

                    expect(
                        screen.queryByRole(
                            "heading",
                            {
                                name: "Test Dashboard",
                            },
                        ),
                    ).not.toBeInTheDocument();

                    await view.user.click(
                        pendingButton,
                    );

                    expect(calls).toBe(1);

                    gate.release();

                    expect(
                        await screen.findByRole(
                            "heading",
                            {
                                name: "Test Dashboard",
                            },
                        ),
                    ).toBeInTheDocument();

                    expectPath("/dashboard");

                    expect(
                        getAuthState(),
                    ).toMatchObject({
                        status: "authenticated",
                        user: fixtureUser,
                    });

                    expect(
                        getAccessToken(),
                    ).toBe(TEST_ACCESS_TOKEN);

                    expect(payloads).toEqual([
                        loginCredentials,
                    ]);

                    expect(calls).toBe(1);

                    expect(
                        browserSync.getMaxActiveLockCount(),
                    ).toBe(1);
                } finally {
                    gate.release();
                }
            },
        );
    });

    describe("Login failure handling", () => {
        const errorCases = [
            {
                status: 400,
                expected:
                    "입력 정보를 확인해 주세요.",
            },
            {
                status: 401,
                expected:
                    "이메일 또는 비밀번호가 올바르지 않습니다.",
            },
            {
                status: 403,
                expected:
                    "로그인 요청이 허용되지 않았습니다.",
            },
            {
                status: 429,
                expected:
                    "로그인 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
            },
            {
                status: 500,
                expected:
                    "서버에 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.",
            },
        ];

        it.each(errorCases)(
            "handles HTTP $status without exposing raw server errors",
            async ({ status, expected }) => {
                let calls = 0;

                mockServer.use(
                    http.post(LOGIN_URL, () => {
                        calls += 1;

                        return mockApiError(
                            status,
                            "SYNTHETIC_TEST_ERROR",
                            PRIVATE_ERROR,
                        );
                    }),
                );

                const view = renderForm("/login");

                await fillLogin(view.user);

                await view.user.click(
                    loginButton(),
                );

                expect(
                    await screen.findByRole("alert"),
                ).toHaveTextContent(expected);

                expect(
                    screen.queryByText(
                        PRIVATE_ERROR,
                    ),
                ).not.toBeInTheDocument();

                await waitFor(() => {
                    expect(
                        loginButton(),
                    ).toBeEnabled();
                });

                expect(
                    screen.getByLabelText(/^이메일$/),
                ).toHaveValue(
                    loginCredentials.email,
                );

                expect(calls).toBe(1);
                expectPath("/login");
                expectUnauthenticated();
            },
        );

        it(
            "handles a network failure without authenticating",
            async () => {
                let calls = 0;

                mockServer.use(
                    http.post(LOGIN_URL, () => {
                        calls += 1;

                        return mockNetworkError();
                    }),
                );

                const view = renderForm("/login");

                await fillLogin(view.user);

                await view.user.click(
                    loginButton(),
                );

                expect(
                    await screen.findByRole("alert"),
                ).toHaveTextContent(
                    "네트워크 연결을 확인해 주세요.",
                );

                expect(
                    loginButton(),
                ).toBeEnabled();

                expect(calls).toBe(1);
                expectPath("/login");
                expectUnauthenticated();
            },
        );

        it(
            "allows a failed login to be retried successfully",
            async () => {
                const gate = createGate();

                let calls = 0;

                mockServer.use(
                    http.post(
                        LOGIN_URL,
                        async () => {
                            calls += 1;

                            if (calls === 1) {
                                return mockApiError(
                                    401,
                                    "UNAUTHORIZED",
                                    PRIVATE_ERROR,
                                );
                            }

                            await gate.promise;

                            return mockJson(
                                createLoginResponse(),
                            );
                        },
                    ),
                );

                try {
                    const view = renderForm(
                        "/login",
                    );

                    await fillLogin(view.user);

                    await view.user.click(
                        loginButton(),
                    );

                    await screen.findByRole(
                        "alert",
                    );

                    expectUnauthenticated();

                    await waitFor(() => {
                        expect(
                            loginButton(),
                        ).toBeEnabled();
                    });

                    await view.user.click(
                        loginButton(),
                    );

                    await waitFor(() => {
                        expect(calls).toBe(2);
                    });

                    expect(
                        screen.queryByRole("alert"),
                    ).not.toBeInTheDocument();

                    gate.release();

                    expect(
                        await screen.findByRole(
                            "heading",
                            {
                                name: "Test Dashboard",
                            },
                        ),
                    ).toBeInTheDocument();

                    expectPath("/dashboard");

                    expect(
                        getAuthState().status,
                    ).toBe("authenticated");

                    expect(calls).toBe(2);
                } finally {
                    gate.release();
                }
            },
        );

        it(
            "navigates from login to signup",
            async () => {
                const view = renderForm("/login");

                await view.user.click(
                    screen.getByRole("link", {
                        name: "회원가입",
                    }),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "회원가입",
                            level: 1,
                        },
                    ),
                ).toBeInTheDocument();

                expectPath("/signup");
                expectUnauthenticated();
            },
        );
    });

    describe("Signup form validation", () => {
        const validValues = {
            ...signupCredentials,
            passwordConfirm:
                signupCredentials.password,
        };

        const invalidCases = [
            {
                name: "missing nickname",
                values: {
                    ...validValues,
                    nickname: "",
                },
                field: "닉네임",
            },
            {
                name: "missing email",
                values: {
                    ...validValues,
                    email: "",
                },
                field: "이메일",
            },
            {
                name: "missing password",
                values: {
                    ...validValues,
                    password: "",
                },
                field: "비밀번호",
            },
            {
                name: "missing password confirmation",
                values: {
                    ...validValues,
                    passwordConfirm: "",
                },
                field: "비밀번호 확인",
            },
            {
                name: "malformed email",
                values: {
                    ...validValues,
                    email: "invalid-email",
                },
                field: "이메일",
            },
        ];

        it.each(invalidCases)(
            "blocks $name before making an API request",
            async ({ values, field }) => {
                let calls = 0;

                mockServer.use(
                    http.post(SIGNUP_URL, () => {
                        calls += 1;

                        return mockJson(
                            createSignupResponse(),
                            201,
                        );
                    }),
                );

                const view = renderForm("/signup");

                await fillSignup(
                    view.user,
                    values,
                );

                expect(
                    screen.getByLabelText(
                        new RegExp(`^${field}$`),
                    ),
                ).toBeInvalid();

                await view.user.click(
                    signupButton(),
                );

                expect(calls).toBe(0);

                expect(
                    signupButton(),
                ).toBeEnabled();

                expect(
                    window.alert,
                ).not.toHaveBeenCalled();

                expectPath("/signup");
                expectUnauthenticated();
            },
        );

        it(
            "rejects mismatched passwords without invoking signup",
            async () => {
                let calls = 0;

                mockServer.use(
                    http.post(SIGNUP_URL, () => {
                        calls += 1;

                        return mockJson(
                            createSignupResponse(),
                            201,
                        );
                    }),
                );

                const view = renderForm("/signup");

                await fillSignup(view.user, {
                    ...validValues,
                    passwordConfirm:
                        "DifferentSyntheticPassword!123",
                });

                await view.user.click(
                    signupButton(),
                );

                expect(
                    screen.getByText(
                        "비밀번호가 일치하지 않습니다.",
                    ),
                ).toBeInTheDocument();

                expect(calls).toBe(0);

                expect(
                    signupButton(),
                ).toBeEnabled();

                expect(
                    window.alert,
                ).not.toHaveBeenCalled();

                expectPath("/signup");
                expectUnauthenticated();
            },
        );
    });

    describe("Signup success and loading", () => {
        it(
            "submits the signup payload only once and redirects to login",
            async () => {
                const gate = createGate();

                let calls = 0;

                const payloads: unknown[] = [];

                mockServer.use(
                    http.post(
                        SIGNUP_URL,
                        async ({ request }) => {
                            calls += 1;

                            payloads.push(
                                await request.json(),
                            );

                            await gate.promise;

                            return mockJson(
                                createSignupResponse(
                                    fixtureUser,
                                ),
                                201,
                            );
                        },
                    ),
                );

                try {
                    const view = renderForm(
                        "/signup",
                    );

                    await fillSignup(view.user);

                    await view.user.click(
                        signupButton(),
                    );

                    await waitFor(() => {
                        expect(calls).toBe(1);
                    });

                    const pendingButton =
                        screen.getByRole(
                            "button",
                            {
                                name: "회원가입 중...",
                            },
                        );

                    expect(
                        pendingButton,
                    ).toBeDisabled();

                    expectPath("/signup");

                    expectUnauthenticated();

                    expect(
                        window.alert,
                    ).not.toHaveBeenCalled();

                    await view.user.click(
                        pendingButton,
                    );

                    expect(calls).toBe(1);

                    gate.release();

                    expect(
                        await screen.findByRole(
                            "heading",
                            {
                                name: "로그인",
                                level: 1,
                            },
                        ),
                    ).toBeInTheDocument();

                    expectPath("/login");

                    expectUnauthenticated();

                    expect(payloads).toEqual([
                        signupCredentials,
                    ]);

                    expect(
                        payloads[0],
                    ).not.toHaveProperty(
                        "passwordConfirm",
                    );

                    expect(
                        window.alert,
                    ).toHaveBeenCalledExactlyOnceWith(
                        "회원가입이 완료되었습니다.",
                    );

                    expect(calls).toBe(1);
                } finally {
                    gate.release();
                }
            },
        );
    });

    describe("Signup failure handling", () => {
        const errorCases = [
            {
                status: 400,
                code: "VALIDATION_ERROR",
                message:
                    "입력 정보를 확인해 주세요.",
            },
            {
                status: 409,
                code: "EMAIL_ALREADY_EXISTS",
                message:
                    "이미 사용 중인 이메일입니다.",
            },
            {
                status: 429,
                code: "RATE_LIMIT_EXCEEDED",
                message:
                    "요청이 너무 많습니다.",
            },
        ];

        it.each(errorCases)(
            "displays the public HTTP $status error",
            async ({
                status,
                code,
                message,
            }) => {
                let calls = 0;

                mockServer.use(
                    http.post(SIGNUP_URL, () => {
                        calls += 1;

                        return mockApiError(
                            status,
                            code,
                            "Synthetic confidential SQL and credential detail",
                        );
                    }),
                );

                const view = renderForm("/signup");

                await fillSignup(view.user);

                await view.user.click(
                    signupButton(),
                );

                expect(
                    await screen.findByText(
                        message,
                    ),
                ).toBeInTheDocument();

                expect(
                    signupButton(),
                ).toBeEnabled();

                expect(
                    screen.getByLabelText(
                        /^이메일$/,
                    ),
                ).toHaveValue(
                    signupCredentials.email,
                );

                expect(
                    window.alert,
                ).not.toHaveBeenCalled();

                expect(calls).toBe(1);
                expectPath("/signup");
                expectUnauthenticated();

                expect(
                    screen.queryByText("Synthetic confidential SQL and credential detail"),
                ).not.toBeInTheDocument();
},
        );

        it(
            "uses the default message when a server error has no public message",
            async () => {
                let calls = 0;

                mockServer.use(
                    http.post(SIGNUP_URL, () => {
                        calls += 1;

                        return mockJson(
                            {
                                success: false,
                                code:
                                    "INTERNAL_SERVER_ERROR",
                                details: PRIVATE_ERROR,
                            },
                            500,
                        );
                    }),
                );

                const view = renderForm("/signup");

                await fillSignup(view.user);

                await view.user.click(
                    signupButton(),
                );

                expect(
                    await screen.findByText(
                        SIGNUP_FALLBACK,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByText(
                        PRIVATE_ERROR,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    signupButton(),
                ).toBeEnabled();

                expect(
                    window.alert,
                ).not.toHaveBeenCalled();

                expect(calls).toBe(1);
                expectPath("/signup");
                expectUnauthenticated();
            },
        );

        it(
            "handles a network failure and restores the submit button",
            async () => {
                let calls = 0;

                mockServer.use(
                    http.post(SIGNUP_URL, () => {
                        calls += 1;

                        return mockNetworkError();
                    }),
                );

                const view = renderForm("/signup");

                await fillSignup(view.user);

                await view.user.click(
                    signupButton(),
                );

                expect(
                    await screen.findByText(
                        SIGNUP_FALLBACK,
                    ),
                ).toBeInTheDocument();

                expect(
                    signupButton(),
                ).toBeEnabled();

                expect(
                    window.alert,
                ).not.toHaveBeenCalled();

                expect(calls).toBe(1);
                expectPath("/signup");
                expectUnauthenticated();
            },
        );

        it(
            "supports successful retry after a rejected signup",
            async () => {
                const gate = createGate();

                let calls = 0;

                const firstError =
                    "이미 사용 중인 이메일입니다.";

                const payloads: unknown[] = [];

                mockServer.use(
                    http.post(
                        SIGNUP_URL,
                        async ({ request }) => {
                            calls += 1;

                            payloads.push(
                                await request.json(),
                            );

                            if (calls === 1) {
                                return mockApiError(
                                    409,
                                    "EMAIL_ALREADY_EXISTS",
                                    firstError,
                                );
                            }

                            await gate.promise;

                            return mockJson(
                                createSignupResponse(
                                    createUser({
                                        email:
                                            "new-user@example.invalid",
                                    }),
                                ),
                                201,
                            );
                        },
                    ),
                );

                try {
                    const view = renderForm(
                        "/signup",
                    );

                    await fillSignup(view.user);

                    await view.user.click(
                        signupButton(),
                    );

                    await screen.findByText(
                        firstError,
                    );

                    expectUnauthenticated();

                    const emailInput =
                        screen.getByLabelText(
                            /^이메일$/,
                        );

                    await view.user.clear(
                        emailInput,
                    );

                    await view.user.type(
                        emailInput,
                        "new-user@example.invalid",
                    );

                    await view.user.click(
                        signupButton(),
                    );

                    await waitFor(() => {
                        expect(calls).toBe(2);
                    });

                    expect(
                        screen.queryByText(
                            firstError,
                        ),
                    ).not.toBeInTheDocument();

                    gate.release();

                    expect(
                        await screen.findByRole(
                            "heading",
                            {
                                name: "로그인",
                                level: 1,
                            },
                        ),
                    ).toBeInTheDocument();

                    expect(payloads).toEqual([
                        signupCredentials,
                        {
                            ...signupCredentials,
                            email:
                                "new-user@example.invalid",
                        },
                    ]);

                    expect(
                        window.alert,
                    ).toHaveBeenCalledTimes(1);

                    expectPath("/login");
                    expectUnauthenticated();

                    expect(calls).toBe(2);
                } finally {
                    gate.release();
                }
            },
        );

        it(
            "navigates from signup to login",
            async () => {
                const view = renderForm("/signup");

                await view.user.click(
                    screen.getByRole("link", {
                        name: "로그인",
                    }),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "로그인",
                            level: 1,
                        },
                    ),
                ).toBeInTheDocument();

                expectPath("/login");
                expectUnauthenticated();
            },
        );
    });
});