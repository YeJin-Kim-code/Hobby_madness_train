import {
    describe,
    expect,
    it,
} from "vitest";

import {
    screen,
    waitFor,
    within,
} from "@testing-library/react";

import {
    Route,
    Routes,
    useLocation,
} from "react-router-dom";

import { http } from "msw";

import DashboardPage from "../../../src/pages/DashboardPage";
import MyPage from "../../../src/pages/MyPage";

import StatCard from "../../../src/components/dashboard/StatCard";
import RecentRecordCard from "../../../src/components/dashboard/RecentRecordCard";

import {
    getAuthState,
} from "../../../src/auth/authStore";

import {
    getAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    renderWithProviders,
} from "../../helpers/render-with-providers";

import {
    createAuthenticatedSession,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
    createDashboardData,
    createEmptyDashboardData,
    createMyPageData,
    createApiResponse,
} from "../../fixtures/api";

import {
    mockJson,
    mockApiError,
    mockNetworkError,
} from "../../mocks/responses";

import {
    mockServer,
} from "../../mocks/server";

const DASHBOARD_URL =
    apiUrl("/dashboard");

const MYPAGE_URL =
    apiUrl("/mypage");

const PRIVATE_ERROR =
    "synthetic private database credentials";

const DASHBOARD_LOADING =
    "대시보드를 불러오는 중입니다...";

const DASHBOARD_ERROR =
    "대시보드 정보를 불러오지 못했습니다.";

const DASHBOARD_NO_DATA =
    "대시보드 데이터가 없습니다.";

const MYPAGE_LOADING =
    "마이페이지를 불러오는 중...";

const MYPAGE_ERROR =
    "마이페이지 정보를 불러오지 못했습니다.";

const MYPAGE_NO_DATA =
    "마이페이지 정보를 찾을 수 없습니다.";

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

function LocationProbe() {
    const location = useLocation();

    return (
        <div data-testid="current-path">
            {location.pathname}
        </div>
    );
}

function DashboardRoutes() {
    return (
        <>
            <LocationProbe />

            <Routes>
                <Route
                    path="/dashboard"
                    element={
                        <DashboardPage />
                    }
                />

                <Route
                    path="/mypage"
                    element={<MyPage />}
                />

                <Route
                    path="/records"
                    element={
                        <h1>Test Records</h1>
                    }
                />

                <Route
                    path="/hobbies"
                    element={
                        <h1>Test Hobbies</h1>
                    }
                />

                <Route
                    path="/stamps"
                    element={
                        <h1>Test Stamps</h1>
                    }
                />
            </Routes>
        </>
    );
}

function renderPage(
    path: "/dashboard" | "/mypage",
) {
    return renderWithProviders(
        <DashboardRoutes />,
        {
            initialEntries: [path],
            auth:
                createAuthenticatedSession(),
        },
    );
}

function expectAuthorization(
    request: Request,
) {
    expect(
        request.headers.get("authorization"),
    ).toBe(
        `Bearer ${TEST_ACCESS_TOKEN}`,
    );
}

function expectAuthenticated() {
    expect(
        getAuthState().status,
    ).toBe("authenticated");

    expect(
        getAccessToken(),
    ).toBe(TEST_ACCESS_TOKEN);
}

function parentOf(
    element: HTMLElement,
): HTMLElement {
    const parent = element.parentElement;

    if (!parent) {
        throw new Error(
            "Expected containing element",
        );
    }

    return parent;
}

function expectDashboardStat(
    label: string,
    value: number,
) {
    const card = parentOf(
        screen.getByText(label, {
            exact: true,
        }),
    );

    expect(
        within(card).getByText(
            String(value),
            {
                exact: true,
            },
        ),
    ).toBeInTheDocument();

    expect(
        within(card).getByText(
            "개",
            {
                exact: true,
            },
        ),
    ).toBeInTheDocument();
}

function expectProfileStat(
    label: string,
    value: number,
) {
    const card = parentOf(
        screen.getByText(label, {
            exact: true,
        }),
    );

    expect(
        within(card).getByText(
            String(value),
            {
                exact: true,
            },
        ),
    ).toBeInTheDocument();
}

function expectActivityStat(
    label: string,
    value: number,
) {
    const description = parentOf(
        screen.getByText(label, {
            exact: true,
        }),
    );

    const row =
        parentOf(description);

    expect(
        within(row).getByText(
            String(value),
            {
                exact: true,
            },
        ),
    ).toBeInTheDocument();
}

function expectDashboardMissing() {
    expect(
        screen.queryByRole(
            "heading",
            {
                name: "나의 활동",
            },
        ),
    ).not.toBeInTheDocument();

    expect(
        screen.queryByRole(
            "heading",
            {
                name: "최근 기록",
            },
        ),
    ).not.toBeInTheDocument();
}

function expectMyPageMissing() {
    expect(
        screen.queryByRole(
            "heading",
            {
                name: "마이페이지",
                level: 1,
            },
        ),
    ).not.toBeInTheDocument();

    expect(
        screen.queryByRole(
            "button",
            {
                name: "로그아웃",
            },
        ),
    ).not.toBeInTheDocument();
}

describe("Dashboard reusable components", () => {
    it.each([
        0,
        27,
    ])(
        "renders StatCard value %s with its unit",
        value => {
            renderWithProviders(
                <StatCard
                    title="Test Activity"
                    value={value}
                    unit="개"
                />,
            );

            expectDashboardStat(
                "Test Activity",
                value,
            );
        },
    );

    it(
        "renders the recent record card information",
        () => {
            renderWithProviders(
                <RecentRecordCard
                    hobby="Reading"
                    title="Synthetic recent record"
                    date="2026. 12. 1."
                />,
            );

            expect(
                screen.getByText(
                    "Reading",
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByRole(
                    "heading",
                    {
                        name:
                            "Synthetic recent record",
                        level: 3,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    "2026. 12. 1.",
                ),
            ).toBeInTheDocument();
        },
    );
});

describe("DashboardPage lifecycle", () => {
    it(
        "renders authenticated dashboard data after loading and exposes working quick navigation",
        async () => {
            const gate = createGate();

            const data =
                createDashboardData();

            data.stats = {
                hobbyCount: 5,
                recordCount: 12,
                stampCount: 8,
            };

            data.recentRecords = [
                {
                    id: 301,
                    title:
                        "Latest hiking record",
                    content:
                        "Mountain activity",
                    createdAt:
                        "2026-12-02T09:00:00.000Z",
                    hobby: {
                        id: 202,
                        name: "Hiking",
                    },
                },
                {
                    id: 302,
                    title:
                        "Recent reading record",
                    content:
                        "Reading activity",
                    createdAt:
                        "2026-12-01T09:00:00.000Z",
                    hobby: {
                        id: 201,
                        name: "Reading",
                    },
                },
            ];

            let calls = 0;

            mockServer.use(
                http.get(
                    DASHBOARD_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                data,
                            ),
                        );
                    },
                ),
            );

            try {
                const view =
                    renderPage(
                        "/dashboard",
                    );

                await waitFor(() => {
                    expect(calls).toBe(1);
                });

                expect(
                    screen.getByText(
                        DASHBOARD_LOADING,
                    ),
                ).toBeInTheDocument();

                expectDashboardMissing();

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name:
                                "안녕하세요 👋",
                            level: 1,
                        },
                    ),
                ).toBeInTheDocument();

                expectDashboardStat(
                    "나의 취미",
                    5,
                );

                expectDashboardStat(
                    "전체 기록",
                    12,
                );

                expectDashboardStat(
                    "획득 스탬프",
                    8,
                );

                for (
                    const record of
                    data.recentRecords
                ) {
                    const heading =
                        screen.getByRole(
                            "heading",
                            {
                                name:
                                    record.title,
                                level: 3,
                            },
                        );

                    const card =
                        parentOf(
                            parentOf(
                                heading,
                            ),
                        );

                    expect(
                        within(card).getByText(
                            record.hobby.name,
                        ),
                    ).toBeInTheDocument();

                    expect(
                        within(card).getByText(
                            new Date(
                                record.createdAt,
                            ).toLocaleDateString(
                                "ko-KR",
                            ),
                        ),
                    ).toBeInTheDocument();
                }

                const recordHeadings =
                    screen.getAllByRole(
                        "heading",
                        {
                            level: 3,
                        },
                    );

                expect(
                    recordHeadings.map(
                        heading =>
                            heading.textContent,
                    ),
                ).toEqual([
                    "Latest hiking record",
                    "Recent reading record",
                ]);

                expect(
                    screen.queryByText(
                        DASHBOARD_LOADING,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.getByRole(
                        "link",
                        {
                            name: "전체 보기",
                        },
                    ),
                ).toHaveAttribute(
                    "href",
                    "/records",
                );

                expect(
                    screen.getByRole(
                        "link",
                        {
                            name:
                                "기록 작성하기",
                        },
                    ),
                ).toHaveAttribute(
                    "href",
                    "/records",
                );

                expect(
                    screen.getByRole(
                        "link",
                        {
                            name:
                                "취미 둘러보기",
                        },
                    ),
                ).toHaveAttribute(
                    "href",
                    "/hobbies",
                );

                expect(
                    screen.getByRole(
                        "link",
                        {
                            name:
                                "스탬프 확인하기",
                        },
                    ),
                ).toHaveAttribute(
                    "href",
                    "/stamps",
                );

                await view.user.click(
                    screen.getByRole(
                        "link",
                        {
                            name:
                                "기록 작성하기",
                        },
                    ),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name:
                                "Test Records",
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByTestId(
                        "current-path",
                    ),
                ).toHaveTextContent(
                    "/records",
                );

                expect(calls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders zero activity and the recent record empty state",
        async () => {
            mockServer.use(
                http.get(
                    DASHBOARD_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse(
                                createEmptyDashboardData(),
                            ),
                        );
                    },
                ),
            );

            renderPage(
                "/dashboard",
            );

            expect(
                await screen.findByText(
                    "아직 작성한 기록이 없습니다.",
                ),
            ).toBeInTheDocument();

            expectDashboardStat(
                "나의 취미",
                0,
            );

            expectDashboardStat(
                "전체 기록",
                0,
            );

            expectDashboardStat(
                "획득 스탬프",
                0,
            );

            expect(
                screen.queryAllByRole(
                    "heading",
                    {
                        level: 3,
                    },
                ),
            ).toHaveLength(0);

            expect(
                screen.getByRole(
                    "link",
                    {
                        name:
                            "기록 작성하기",
                    },
                ),
            ).toBeInTheDocument();

            expectAuthenticated();
        },
    );

    it(
        "uses the no-data state for a successful null response",
        async () => {
            mockServer.use(
                http.get(
                    DASHBOARD_URL,
                    () => mockJson(
                        createApiResponse(null),
                    ),
                ),
            );

            renderPage(
                "/dashboard",
            );

            expect(
                await screen.findByText(
                    DASHBOARD_NO_DATA,
                ),
            ).toBeInTheDocument();

            expectDashboardMissing();

            expect(
                screen.queryByText(
                    DASHBOARD_LOADING,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    DASHBOARD_ERROR,
                ),
            ).not.toBeInTheDocument();

            expectAuthenticated();
        },
    );

    it(
        "renders defined fallbacks for missing record title and hobby name",
        async () => {
            const data = {
                ...createDashboardData(),
                recentRecords: [
                    {
                        id: 901,
                        content:
                            "Content fallback",
                        createdAt:
                            "2026-12-01T09:00:00.000Z",
                        hobby: {
                            id: 201,
                            name: "Reading",
                        },
                    },
                    {
                        id: 902,
                        createdAt:
                            "2026-12-01T09:00:00.000Z",
                    },
                ],
            };

            mockServer.use(
                http.get(
                    DASHBOARD_URL,
                    () => mockJson(
                        createApiResponse(
                            data,
                        ),
                    ),
                ),
            );

            renderPage(
                "/dashboard",
            );

            expect(
                await screen.findByRole(
                    "heading",
                    {
                        name:
                            "Content fallback",
                        level: 3,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByRole(
                    "heading",
                    {
                        name: "취미 기록",
                        level: 3,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    "취미",
                    {
                        exact: true,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getAllByRole(
                    "heading",
                    {
                        level: 3,
                    },
                ),
            ).toHaveLength(2);
        },
    );

    it.each([
        "server",
        "network",
    ] as const)(
        "handles a %s dashboard failure safely",
        async failure => {
            let calls = 0;

            mockServer.use(
                http.get(
                    DASHBOARD_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        if (
                            failure ===
                            "network"
                        ) {
                            return mockNetworkError();
                        }

                        return mockApiError(
                            500,
                            "INTERNAL_SERVER_ERROR",
                            PRIVATE_ERROR,
                        );
                    },
                ),
            );

            renderPage(
                "/dashboard",
            );

            expect(
                await screen.findByText(
                    DASHBOARD_ERROR,
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    DASHBOARD_LOADING,
                ),
            ).not.toBeInTheDocument();

            expectDashboardMissing();

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});

describe("MyPage lifecycle", () => {
    it(
        "renders the authenticated user profile and every activity statistic",
        async () => {
            const gate = createGate();

            const data =
                createMyPageData();

            data.stats = {
                hobbyCount: 2,
                recordCount: 11,
                stampCount: 7,
                postCount: 4,
                commentCount: 9,
            };

            let calls = 0;

            mockServer.use(
                http.get(
                    MYPAGE_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                data,
                            ),
                        );
                    },
                ),
            );

            try {
                renderPage(
                    "/mypage",
                );

                await waitFor(() => {
                    expect(calls).toBe(1);
                });

                expect(
                    screen.getByText(
                        MYPAGE_LOADING,
                    ),
                ).toBeInTheDocument();

                expectMyPageMissing();

                expect(
                    screen.queryByText(
                        data.user.email,
                    ),
                ).not.toBeInTheDocument();

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name:
                                "마이페이지",
                            level: 1,
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByRole(
                        "heading",
                        {
                            name:
                                data.user.nickname,
                            level: 2,
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        data.user.email,
                    ),
                ).toBeInTheDocument();

                expectProfileStat(
                    "취미",
                    2,
                );

                expectProfileStat(
                    "기록",
                    11,
                );

                expectProfileStat(
                    "스탬프",
                    7,
                );

                expectActivityStat(
                    "📝 작성한 게시글",
                    4,
                );

                expectActivityStat(
                    "💬 작성한 댓글",
                    9,
                );

                expectActivityStat(
                    "🏆 획득한 스탬프",
                    7,
                );

                expectActivityStat(
                    "❤️ 관심 취미",
                    2,
                );

                expect(
                    screen.getByRole(
                        "button",
                        {
                            name:
                                "로그아웃",
                        },
                    ),
                ).toBeEnabled();

                expect(
                    screen.queryByText(
                        TEST_ACCESS_TOKEN,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.queryByText(
                        MYPAGE_LOADING,
                    ),
                ).not.toBeInTheDocument();

                expect(calls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders the user profile with all zero activity statistics",
        async () => {
            const data =
                createMyPageData();

            data.stats = {
                hobbyCount: 0,
                recordCount: 0,
                stampCount: 0,
                postCount: 0,
                commentCount: 0,
            };

            mockServer.use(
                http.get(
                    MYPAGE_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse(
                                data,
                            ),
                        );
                    },
                ),
            );

            renderPage(
                "/mypage",
            );

            expect(
                await screen.findByRole(
                    "heading",
                    {
                        name: data.user.nickname,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    data.user.email,
                ),
            ).toBeInTheDocument();

            expectProfileStat("취미", 0);
            expectProfileStat("기록", 0);
            expectProfileStat("스탬프", 0);

            expectActivityStat(
                "📝 작성한 게시글",
                0,
            );

            expectActivityStat(
                "💬 작성한 댓글",
                0,
            );

            expectActivityStat(
                "🏆 획득한 스탬프",
                0,
            );

            expectActivityStat(
                "❤️ 관심 취미",
                0,
            );

            expect(
                screen.queryByText(
                    MYPAGE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expectAuthenticated();
        },
    );

    it(
        "renders the no-data state for a null profile response",
        async () => {
            mockServer.use(
                http.get(
                    MYPAGE_URL,
                    () => mockJson(
                        createApiResponse(null),
                    ),
                ),
            );

            renderPage("/mypage");

            expect(
                await screen.findByText(
                    MYPAGE_NO_DATA,
                ),
            ).toBeInTheDocument();

            expectMyPageMissing();

            expect(
                screen.queryByText(
                    MYPAGE_LOADING,
                ),
            ).not.toBeInTheDocument();

            expectAuthenticated();
        },
    );

    it.each([
        "server",
        "network",
    ] as const)(
        "handles a %s profile failure without exposing internal details",
        async failure => {
            let calls = 0;

            mockServer.use(
                http.get(
                    MYPAGE_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        if (
                            failure ===
                            "network"
                        ) {
                            return mockNetworkError();
                        }

                        return mockApiError(
                            500,
                            "INTERNAL_SERVER_ERROR",
                            PRIVATE_ERROR,
                        );
                    },
                ),
            );

            renderPage("/mypage");

            expect(
                await screen.findByText(
                    MYPAGE_ERROR,
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    MYPAGE_LOADING,
                ),
            ).not.toBeInTheDocument();

            expectMyPageMissing();

            expect(
                screen.queryByText(
                    createMyPageData()
                        .user.email,
                ),
            ).not.toBeInTheDocument();

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});