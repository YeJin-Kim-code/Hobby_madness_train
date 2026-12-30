import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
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
    useNavigate,
    useNavigationType,
} from "react-router-dom";

import { http } from "msw";

import App from "../../../src/App";
import LoginPage from "../../../src/pages/LoginPage";

import {
    ProtectedRoute,
} from "../../../src/auth/ProtectedRoute";

import {
    getReturnLocation,
} from "../../../src/auth/returnLocation";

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
    createAuthenticatedSession,
    createLoginRequest,
    createLoginResponse,
    createRefreshResponse,
    TEST_ACCESS_TOKEN,
    TEST_REFRESHED_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
} from "../../fixtures/api";

import {
    mockJson,
    mockApiError,
} from "../../mocks/responses";

import {
    mockServer,
} from "../../mocks/server";

const PROTECTED_PATHS = [
    "/dashboard",
    "/hobbies",
    "/records",
    "/stamps",
    "/posts",
    "/posts/write",
    "/posts/42/edit",
    "/posts/42/comments",
    "/ai",
    "/mypage",
] as const;

const DEEP_PATH =
    "/posts/42/comments?sort=latest&page=2#comment-list";

const LOGIN_HEADING = {
    name: "로그인",
    level: 1,
} as const;

function LocationProbe() {
    const location = useLocation();
    const navigationType = useNavigationType();
    const navigate = useNavigate();

    return (
        <>
            <div data-testid="current-location">
                {location.pathname}
                {location.search}
                {location.hash}
            </div>

            <div data-testid="location-state">
                {JSON.stringify(location.state)}
            </div>

            <div data-testid="navigation-type">
                {navigationType}
            </div>

            <button
                type="button"
                onClick={() => navigate(-1)}
            >
                Test Back
            </button>
        </>
    );
}

function ProtectedContent() {
    return (
        <h1>
            Protected content
        </h1>
    );
}

function TestRoutes() {
    return (
        <>
            <LocationProbe />

            <Routes>
                <Route
                    path="/"
                    element={<h1>Public home</h1>}
                />

                <Route
                    path="/login"
                    element={<LoginPage />}
                />

                <Route
                    element={<ProtectedRoute />}
                >
                    {
                        PROTECTED_PATHS.map(path => (
                            <Route
                                key={path}
                                path={path}
                                element={<ProtectedContent />}
                            />
                        ))
                    }
                </Route>
            </Routes>
        </>
    );
}

function currentLocation() {
    return screen.getByTestId(
        "current-location"
    ).textContent;
}

function locationState() {
    const value = screen.getByTestId(
        "location-state"
    ).textContent;

    return JSON.parse(value ?? "null");
}

function createReturnState(
    pathname: unknown,
    search: unknown = "",
    hash: unknown = "",
) {
    return {
        from: {
            pathname,
            search,
            hash,
        },
    };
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

describe("Protected routes and login redirects", () => {
    let browserSync:
        ReturnType<typeof installAuthBrowserSync>;

    beforeEach(() => {
        browserSync = installAuthBrowserSync();
    });

    afterEach(() => {
        try {
            cleanup();
            closeAuthChannel();
        } finally {
            browserSync.restore();
        }
    });

    describe("Real application route protection", () => {
        it.each(PROTECTED_PATHS)(
            "redirects an unauthenticated visitor from %s",
            async path => {
                renderWithProviders(
                    <>
                        <LocationProbe />
                        <App />
                    </>,
                    {
                        initialEntries: [path],
                    },
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        LOGIN_HEADING,
                    ),
                ).toBeInTheDocument();

                expect(
                    currentLocation(),
                ).toBe("/login");

                expect(
                    locationState(),
                ).toEqual(
                    createReturnState(path),
                );

                expect(
                    screen.getByTestId(
                        "navigation-type",
                    ),
                ).toHaveTextContent("REPLACE");

                expect(
                    getAuthState().status,
                ).toBe("unauthenticated");

                expect(
                    getAccessToken(),
                ).toBeNull();
            },
        );
    });

    describe("Protected route lifecycle", () => {
        it(
            "renders protected content for an authenticated user",
            () => {
                const user = createUser();

                renderWithProviders(
                    <TestRoutes />,
                    {
                        initialEntries: [DEEP_PATH],
                        auth: createAuthenticatedSession(
                            user,
                        ),
                    },
                );

                expect(
                    screen.getByRole("heading", {
                        name: "Protected content",
                    }),
                ).toBeInTheDocument();

                expect(
                    screen.queryByRole(
                        "heading",
                        LOGIN_HEADING,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    currentLocation(),
                ).toBe(DEEP_PATH);

                expect(
                    getAccessToken(),
                ).toBe(TEST_ACCESS_TOKEN);

                expect(
                    getAuthState(),
                ).toMatchObject({
                    status: "authenticated",
                    user,
                });
            },
        );

        it(
            "replaces the blocked history entry and preserves its full destination",
            async () => {
                const view = renderWithProviders(
                    <TestRoutes />,
                    {
                        initialEntries: [
                            "/",
                            DEEP_PATH,
                        ],
                        initialIndex: 1,
                    },
                );

                await screen.findByRole(
                    "heading",
                    LOGIN_HEADING,
                );

                expect(
                    currentLocation(),
                ).toBe("/login");

                expect(
                    locationState(),
                ).toEqual(
                    createReturnState(
                        "/posts/42/comments",
                        "?sort=latest&page=2",
                        "#comment-list",
                    ),
                );

                expect(
                    screen.getByTestId(
                        "navigation-type",
                    ),
                ).toHaveTextContent("REPLACE");

                await view.user.click(
                    screen.getByRole("button", {
                        name: "Test Back",
                    }),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "Public home",
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    currentLocation(),
                ).toBe("/");
            },
        );

        it(
            "hides protected content until successful session restoration",
            async () => {
                const gate = createGate();
                const user = createUser();

                let refreshCalls = 0;
                let userCalls = 0;

                mockServer.use(
                    http.post(
                        apiUrl("/auth/refresh"),
                        async () => {
                            refreshCalls += 1;

                            await gate.promise;

                            return mockJson(
                                createRefreshResponse(),
                            );
                        },
                    ),

                    http.get(
                        apiUrl("/mypage"),
                        ({ request }) => {
                            userCalls += 1;

                            expect(
                                request.headers.get(
                                    "authorization",
                                ),
                            ).toBe(
                                `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
                            );

                            return mockJson({
                                data: {
                                    user,
                                },
                            });
                        },
                    ),
                );

                try {
                    renderWithProviders(
                        <TestRoutes />,
                        {
                            initialEntries: [
                                DEEP_PATH,
                            ],
                            auth: {
                                status: "initializing",
                            },
                        },
                    );

                    await waitFor(() => {
                        expect(
                            refreshCalls,
                        ).toBe(1);
                    });

                    expect(
                        screen.getByRole("status"),
                    ).toBeInTheDocument();

                    expect(
                        screen.queryByRole("heading", {
                            name: "Protected content",
                        }),
                    ).not.toBeInTheDocument();

                    expect(
                        screen.queryByRole(
                            "heading",
                            LOGIN_HEADING,
                        ),
                    ).not.toBeInTheDocument();

                    expect(userCalls).toBe(0);

                    gate.release();

                    expect(
                        await screen.findByRole(
                            "heading",
                            {
                                name: "Protected content",
                            },
                        ),
                    ).toBeInTheDocument();

                    expect(
                        currentLocation(),
                    ).toBe(DEEP_PATH);

                    expect(
                        screen.queryByRole("status"),
                    ).not.toBeInTheDocument();

                    expect(refreshCalls).toBe(1);
                    expect(userCalls).toBe(1);

                    expect(
                        getAccessToken(),
                    ).toBe(
                        TEST_REFRESHED_ACCESS_TOKEN,
                    );

                    expect(
                        getAuthState(),
                    ).toMatchObject({
                        status: "authenticated",
                        user,
                    });
                } finally {
                    gate.release();
                }
            },
        );

        it(
            "redirects only after session restoration fails",
            async () => {
                const gate = createGate();
                let refreshCalls = 0;

                mockServer.use(
                    http.post(
                        apiUrl("/auth/refresh"),
                        async () => {
                            refreshCalls += 1;

                            await gate.promise;

                            return mockApiError(
                                401,
                                "UNAUTHORIZED",
                                "Session expired",
                            );
                        },
                    ),
                );

                try {
                    renderWithProviders(
                        <TestRoutes />,
                        {
                            initialEntries: [
                                DEEP_PATH,
                            ],
                            auth: {
                                status: "initializing",
                            },
                        },
                    );

                    await waitFor(() => {
                        expect(
                            refreshCalls,
                        ).toBe(1);
                    });

                    expect(
                        screen.getByRole("status"),
                    ).toBeInTheDocument();

                    expect(
                        screen.queryByRole("heading", {
                            name: "Protected content",
                        }),
                    ).not.toBeInTheDocument();

                    expect(
                        screen.queryByRole(
                            "heading",
                            LOGIN_HEADING,
                        ),
                    ).not.toBeInTheDocument();

                    gate.release();

                    expect(
                        await screen.findByRole(
                            "heading",
                            LOGIN_HEADING,
                        ),
                    ).toBeInTheDocument();

                    expect(
                        currentLocation(),
                    ).toBe("/login");

                    expect(
                        locationState(),
                    ).toEqual(
                        createReturnState(
                            "/posts/42/comments",
                            "?sort=latest&page=2",
                            "#comment-list",
                        ),
                    );

                    expect(
                        getAuthState().status,
                    ).toBe("unauthenticated");

                    expect(
                        getAccessToken(),
                    ).toBeNull();

                    expect(refreshCalls).toBe(1);
                } finally {
                    gate.release();
                }
            },
        );
    });

    describe("Real LoginPage return navigation", () => {
        const cases = [
            {
                name: "restores the original protected destination",
                entry: DEEP_PATH,
                expected: DEEP_PATH,
            },
            {
                name: "uses dashboard for a direct login",
                entry: "/login",
                expected: "/dashboard",
            },
            {
                name: "blocks an externally supplied redirect",
                entry: {
                    pathname: "/login",
                    state: createReturnState(
                        "https://example.invalid/unsafe",
                    ),
                },
                expected: "/dashboard",
            },
        ];

        it.each(cases)(
            "$name",
            async ({ entry, expected }) => {
                const user = createUser();
                const credentials =
                    createLoginRequest(user);

                let loginCalls = 0;

                mockServer.use(
                    http.post(
                        apiUrl("/auth/login"),
                        async ({ request }) => {
                            loginCalls += 1;

                            expect(
                                await request.json(),
                            ).toEqual(credentials);

                            return mockJson(
                                createLoginResponse(user),
                            );
                        },
                    ),
                );

                const view = renderWithProviders(
                    <TestRoutes />,
                    {
                        initialEntries: [
                            "/",
                            entry,
                        ],
                        initialIndex: 1,
                    },
                );

                await screen.findByRole(
                    "heading",
                    LOGIN_HEADING,
                );

                await view.user.type(
                    screen.getByLabelText("이메일"),
                    credentials.email,
                );

                await view.user.type(
                    screen.getByLabelText("비밀번호"),
                    credentials.password,
                );

                await view.user.click(
                    screen.getByRole("button", {
                        name: "로그인",
                    }),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "Protected content",
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    currentLocation(),
                ).toBe(expected);

                expect(
                    screen.getByTestId(
                        "navigation-type",
                    ),
                ).toHaveTextContent("REPLACE");

                expect(
                    getAuthState(),
                ).toMatchObject({
                    status: "authenticated",
                    user,
                });

                expect(
                    getAccessToken(),
                ).toBe(TEST_ACCESS_TOKEN);

                expect(loginCalls).toBe(1);

                await view.user.click(
                    screen.getByRole("button", {
                        name: "Test Back",
                    }),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "Public home",
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    currentLocation(),
                ).toBe("/");

                expect(loginCalls).toBe(1);
            },
        );
    });
});

describe("Return location validation", () => {
    it.each(PROTECTED_PATHS)(
        "allows %s and preserves query and hash",
        path => {
            expect(
                getReturnLocation(
                    createReturnState(
                        path,
                        "?page=2",
                        "#details",
                    ),
                ),
            ).toBe(
                path + "?page=2#details",
            );
        },
    );

    const invalidCases: Array<{
        name: string;
        state: unknown;
    }> = [
        {
            name: "undefined state",
            state: undefined,
        },
        {
            name: "null state",
            state: null,
        },
        {
            name: "missing from property",
            state: {},
        },
        {
            name: "array from property",
            state: { from: [] },
        },
        {
            name: "non-string pathname",
            state: createReturnState(123),
        },
        {
            name: "non-string search",
            state: createReturnState(
                "/posts",
                null,
            ),
        },
        {
            name: "non-string hash",
            state: createReturnState(
                "/posts",
                "",
                123,
            ),
        },
        {
            name: "absolute external URL",
            state: createReturnState(
                "https://example.invalid",
            ),
        },
        {
            name: "protocol-relative URL",
            state: createReturnState(
                "//example.invalid",
            ),
        },
        {
            name: "javascript URL",
            state: createReturnState(
                "javascript:alert(1)",
            ),
        },
        {
            name: "login redirect loop",
            state: createReturnState("/login"),
        },
        {
            name: "unregistered route",
            state: createReturnState("/admin"),
        },
        {
            name: "zero post ID",
            state: createReturnState(
                "/posts/0/edit",
            ),
        },
        {
            name: "leading zero post ID",
            state: createReturnState(
                "/posts/042/comments",
            ),
        },
        {
            name: "out-of-range post ID",
            state: createReturnState(
                "/posts/2147483648/edit",
            ),
        },
        {
            name: "malformed search",
            state: createReturnState(
                "/posts",
                "page=2",
            ),
        },
        {
            name: "malformed hash",
            state: createReturnState(
                "/posts",
                "",
                "details",
            ),
        },
        {
            name: "embedded fragment in query",
            state: createReturnState(
                "/posts",
                "?page=2#invalid",
            ),
        },
        {
            name: "backslash character",
            state: createReturnState(
                "/posts",
                "?next=\\invalid",
            ),
        },
        {
            name: "CRLF characters",
            state: createReturnState(
                "/posts",
                "?q=valid\r\ninvalid",
            ),
        },
    ];

    it.each(invalidCases)(
        "uses dashboard for $name",
        ({ state }) => {
            expect(
                getReturnLocation(state),
            ).toBe("/dashboard");
        },
    );

    it(
        "accepts the maximum valid destination length and post ID",
        () => {
            const pathname =
                "/posts/2147483647/edit";

            const search =
                "?" +
                "a".repeat(
                    2048 - pathname.length - 1,
                );

            const destination =
                pathname + search;

            expect(
                destination.length,
            ).toBe(2048);

            expect(
                getReturnLocation(
                    createReturnState(
                        pathname,
                        search,
                    ),
                ),
            ).toBe(destination);
        },
    );

    it(
        "rejects a destination longer than 2048 characters",
        () => {
            const pathname = "/posts";

            const search =
                "?" +
                "a".repeat(
                    2049 - pathname.length - 1,
                );

            expect(
                (pathname + search).length,
            ).toBe(2049);

            expect(
                getReturnLocation(
                    createReturnState(
                        pathname,
                        search,
                    ),
                ),
            ).toBe("/dashboard");
        },
    );
});