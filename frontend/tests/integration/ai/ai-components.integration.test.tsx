import {
    describe,
    expect,
    it,
} from "vitest";

import {
    screen,
    waitFor,
} from "@testing-library/react";

import { http } from "msw";

import AiPage from "../../../src/pages/AiPage";

import {
    summarizePost,
} from "../../../src/api/ai";

import {
    AiResponseValidationError,
} from "../../../src/api/aiResponseValidator";

import {
    getAuthState,
} from "../../../src/auth/authStore";

import {
    getAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    renderWithProviders,
    initializeTestAuth,
} from "../../helpers/render-with-providers";

import {
    createAuthenticatedSession,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
    createHobbyAnalysisResponse,
    createPostSummaryResponse,
    TEST_REQUEST_ID,
} from "../../fixtures/api";

import {
    mockJson,
    mockApiError,
    mockNetworkError,
} from "../../mocks/responses";

import {
    mockServer,
} from "../../mocks/server";

const ANALYSIS_URL =
    apiUrl("/ai/me/hobby-analysis");

const SUMMARY_URL =
    apiUrl("/ai/posts/501/summary");

const PRIVATE_ERROR =
    "synthetic private provider credential details";

const EMPTY_TITLE =
    "아직 분석 결과가 없습니다.";

const ANALYZE_LABEL =
    "내 취미 분석하기";

const REANALYZE_LABEL =
    "내 취미 다시 분석하기";

const LOADING_LABEL =
    "AI가 분석 중...";

const INVALID_RESPONSE =
    "AI 응답 형식이 올바르지 않습니다.";

const REQUEST_ID_SUFFIX =
    `오류 추적 ID: ${TEST_REQUEST_ID}`;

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

function renderAiPage() {
    return renderWithProviders(
        <AiPage />,
        {
            initialEntries: ["/ai"],
            auth:
                createAuthenticatedSession(),
        },
    );
}

function analyzeButton() {
    return screen.getByRole(
        "button",
        {
            name: ANALYZE_LABEL,
        },
    );
}

function reanalyzeButton() {
    return screen.getByRole(
        "button",
        {
            name: REANALYZE_LABEL,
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

function expectEmptyAnalysis() {
    expect(
        screen.getByRole(
            "heading",
            {
                name: EMPTY_TITLE,
            },
        ),
    ).toBeInTheDocument();

    expect(
        screen.queryByText(
            "나의 취미 유형",
        ),
    ).not.toBeInTheDocument();

    expect(
        screen.queryByRole(
            "heading",
            {
                name: "AI가 발견한 특징",
            },
        ),
    ).not.toBeInTheDocument();
}

describe("AI hobby analysis lifecycle", () => {
    it(
        "shows loading, blocks repeated clicks and renders a validated Explorer response",
        async () => {
            const gate = createGate();

            const response =
                createHobbyAnalysisResponse();

            response.data.stats = {
                totalRecords: 12,
                mostActiveHobby: "Reading",
                thisMonthCount: 4,
            };

            const bodies: unknown[] = [];

            let calls = 0;

            mockServer.use(
                http.post(
                    ANALYSIS_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        bodies.push(
                            await request.json(),
                        );

                        await gate.promise;

                        return mockJson(
                            response,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderAiPage();

                expectEmptyAnalysis();

                expect(calls).toBe(0);

                expect(
                    analyzeButton(),
                ).toBeEnabled();

                await view.user.click(
                    analyzeButton(),
                );

                await waitFor(() => {
                    expect(calls).toBe(1);
                    expect(
                        bodies,
                    ).toHaveLength(1);
                });

                const pendingButton =
                    screen.getByRole(
                        "button",
                        {
                            name:
                                LOADING_LABEL,
                        },
                    );

                expect(
                    pendingButton,
                ).toBeDisabled();

                expectEmptyAnalysis();

                await view.user.click(
                    pendingButton,
                );

                expect(calls).toBe(1);

                expect(bodies).toEqual([
                    {},
                ]);

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "Explorer",
                            level: 2,
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        response.data.description,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByRole(
                        "heading",
                        {
                            name:
                                "새로운 취미를 찾아다니는 탐험형",
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText("🧭", {
                        exact: true,
                    }),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        "총 기록",
                    ).parentElement,
                ).toHaveTextContent(
                    "12",
                );

                expect(
                    screen.getByText(
                        "가장 많이 한 취미",
                    ).parentElement,
                ).toHaveTextContent(
                    "Reading",
                );

                expect(
                    screen.getByText(
                        "이번 달 활동",
                    ).parentElement,
                ).toHaveTextContent(
                    "4회",
                );

                expect(
                    screen.getByText(
                        "🧭 새로운 취미를 경험하는 것을 좋아해요.",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        "✨ 다양한 분야에 관심을 가지고 있어요.",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        "🚀 새로운 활동을 시작하는 데 적극적이에요.",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByRole(
                        "heading",
                        {
                            name: EMPTY_TITLE,
                        },
                    ),
                ).not.toBeInTheDocument();

                expect(
                    reanalyzeButton(),
                ).toBeEnabled();

                expect(calls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    const typeCases = [
        {
            type: "Deep Digger",
            icon: "🔎",
            title:
                "한 가지 취미를 깊게 파고드는 몰입형",
            trait:
                "📚 좋아하는 취미를 꾸준히 이어가는 편이에요.",
        },
        {
            type: "Connector",
            icon: "🤝",
            title:
                "사람들과 함께 취미를 즐기는 교류형",
            trait:
                "🤝 다른 사람과 함께하는 활동을 좋아해요.",
        },
        {
            type: "Achiever",
            icon: "🏆",
            title:
                "목표와 성취를 중요하게 생각하는 도전형",
            trait:
                "🏆 목표를 세우고 달성하는 것을 좋아해요.",
        },
        {
            type: "Healing",
            icon: "🌿",
            title:
                "취미를 통해 휴식과 여유를 찾는 힐링형",
            trait:
                "🌿 취미를 통해 편안함을 얻는 편이에요.",
        },
    ] as const;

    it.each(typeCases)(
        "renders the $type result with its correct icon, title and traits",
        async ({
            type,
            icon,
            title,
            trait,
        }) => {
            const response =
                createHobbyAnalysisResponse();

            response.data.type = type;

            response.data.description =
                `Synthetic ${type} description`;

            let calls = 0;

            mockServer.use(
                http.post(
                    ANALYSIS_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            response,
                        );
                    },
                ),
            );

            const view =
                renderAiPage();

            await view.user.click(
                analyzeButton(),
            );

            expect(
                await screen.findByRole(
                    "heading",
                    {
                        name: type,
                        level: 2,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByRole(
                    "heading",
                    {
                        name: title,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    icon,
                    {
                        exact: true,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByText(trait),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    response.data.description,
                ),
            ).toBeInTheDocument();

            expect(
                reanalyzeButton(),
            ).toBeEnabled();

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});

describe("AI error response presentation", () => {
    const errorCases = [
        {
            name: "disabled AI",
            status: 503,
            code: "AI_DISABLED",
            expected:
                "현재 AI 기능이 비활성화되어 있습니다.",
        },
        {
            name: "unavailable AI",
            status: 503,
            code: "AI_UNAVAILABLE",
            expected:
                "AI 서비스를 이용할 수 없습니다.",
        },
        {
            name: "user quota rejection",
            status: 429,
            code: "AI_RATE_LIMIT_EXCEEDED",
            expected:
                "AI 사용량 한도에 도달했습니다.",
        },
        {
            name: "global quota rejection",
            status: 429,
            code: "AI_RATE_LIMIT_EXCEEDED",
            expected:
                "AI 사용량 한도에 도달했습니다.",
        },
        {
            name: "HTTP rate limit fallback",
            status: 429,
            code: "RATE_LIMIT_EXCEEDED",
            expected:
                "AI 사용량 한도에 도달했습니다.",
        },
        {
            name: "provider timeout",
            status: 504,
            code: "AI_TIMEOUT",
            expected:
                "AI 응답 시간이 초과되었습니다.",
        },
        {
            name: "provider failure",
            status: 502,
            code: "AI_PROVIDER_ERROR",
            expected:
                "AI 서비스 오류가 발생했습니다.",
        },
        {
            name: "request already in progress",
            status: 409,
            code: "AI_REQUEST_IN_PROGRESS",
            expected:
                "AI 요청을 처리 중입니다.",
        },
        {
            name: "source changed",
            status: 409,
            code: "AI_SOURCE_CHANGED",
            expected:
                "원본 기록이 변경되었습니다.",
        },
        {
            name: "forbidden AI request",
            status: 403,
            code: "FORBIDDEN",
            expected:
                "AI 사용 권한이 없습니다.",
        },
        {
            name: "missing hobby records",
            status: 404,
            code: "NOT_FOUND",
            expected:
                "분석할 취미 기록이 없습니다.",
        },
        {
            name: "unexpected server failure",
            status: 500,
            code: "INTERNAL_SERVER_ERROR",
            expected:
                "AI 처리 중 오류가 발생했습니다.",
        },
    ];

    it.each(errorCases)(
        "renders a safe message for $name",
        async ({
            name,
            status,
            code,
            expected,
        }) => {
            let calls = 0;

            mockServer.use(
                http.post(
                    ANALYSIS_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        return mockApiError(
                            status,
                            code,
                            `${PRIVATE_ERROR}: ${name}`,
                            {
                                requestId:
                                    TEST_REQUEST_ID,
                                ...(
                                    status === 429
                                        ? {
                                            retryAfter:
                                                60,
                                        }
                                        : {}
                                ),
                            },
                        );
                    },
                ),
            );

            const view =
                renderAiPage();

            await view.user.click(
                analyzeButton(),
            );

            const message =
                await screen.findByText(
                    `${expected} (${REQUEST_ID_SUFFIX})`,
                );

            expect(
                message,
            ).toBeInTheDocument();

            expect(
                message,
            ).not.toHaveTextContent(
                PRIVATE_ERROR,
            );

            expect(
                screen.queryByText(
                    /synthetic private provider credential details/,
                ),
            ).not.toBeInTheDocument();

            expectEmptyAnalysis();

            expect(
                analyzeButton(),
            ).toBeEnabled();

            expect(
                screen.queryByRole(
                    "button",
                    {
                        name:
                            LOADING_LABEL,
                    },
                ),
            ).not.toBeInTheDocument();

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );

    it(
        "handles a network failure without displaying a fake analysis",
        async () => {
            let calls = 0;

            mockServer.use(
                http.post(
                    ANALYSIS_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        return mockNetworkError();
                    },
                ),
            );

            const view =
                renderAiPage();

            await view.user.click(
                analyzeButton(),
            );

            expect(
                await screen.findByText(
                    "네트워크 연결을 확인해 주세요.",
                ),
            ).toBeInTheDocument();

            expectEmptyAnalysis();

            expect(
                analyzeButton(),
            ).toBeEnabled();

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});

describe("Invalid AI response protection", () => {
    function validResponse() {
        return createHobbyAnalysisResponse();
    }

    const invalidCases = [
        {
            name: "missing response envelope",
            body: {
                result:
                    "invalid response",
            },
        },
        {
            name: "unknown hobby type",
            body: {
                ...validResponse(),
                data: {
                    ...validResponse().data,
                    type: "UnknownType",
                },
            },
        },
        {
            name: "zero sampled records",
            body: {
                ...validResponse(),
                data: {
                    ...validResponse().data,
                    sampledRecordCount: 0,
                },
            },
        },
        {
            name: "inconsistent statistics",
            body: {
                ...validResponse(),
                data: {
                    ...validResponse().data,
                    stats: {
                        totalRecords: 1,
                        mostActiveHobby:
                            "Reading",
                        thisMonthCount: 2,
                    },
                },
            },
        },
        {
            name: "oversized description",
            body: {
                ...validResponse(),
                data: {
                    ...validResponse().data,
                    description:
                        "a".repeat(501),
                },
            },
        },
    ];

    it.each(invalidCases)(
        "rejects $name before result rendering",
        async ({ body }) => {
            let calls = 0;

            mockServer.use(
                http.post(
                    ANALYSIS_URL,
                    () => {
                        calls += 1;

                        return mockJson(body);
                    },
                ),
            );

            const view =
                renderAiPage();

            await view.user.click(
                analyzeButton(),
            );

            expect(
                await screen.findByText(
                    INVALID_RESPONSE,
                ),
            ).toBeInTheDocument();

            expectEmptyAnalysis();

            expect(
                analyzeButton(),
            ).toBeEnabled();

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});

describe("AI reanalysis recovery", () => {
    it(
        "preserves the previous analysis after failure and replaces it only after a successful retry",
        async () => {
            const firstResponse =
                createHobbyAnalysisResponse();

            const nextResponse =
                createHobbyAnalysisResponse();

            nextResponse.data.type =
                "Healing";

            nextResponse.data.description =
                "Recovered healing analysis";

            nextResponse.data.stats = {
                totalRecords: 8,
                mostActiveHobby: "Walking",
                thisMonthCount: 3,
            };

            const gate = createGate();

            let calls = 0;

            mockServer.use(
                http.post(
                    ANALYSIS_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        if (calls === 1) {
                            return mockJson(
                                firstResponse,
                            );
                        }

                        if (calls === 2) {
                            return mockApiError(
                                504,
                                "AI_TIMEOUT",
                                PRIVATE_ERROR,
                            );
                        }

                        await gate.promise;

                        return mockJson(
                            nextResponse,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderAiPage();

                await view.user.click(
                    analyzeButton(),
                );

                await screen.findByRole(
                    "heading",
                    {
                        name: "Explorer",
                        level: 2,
                    },
                );

                await view.user.click(
                    reanalyzeButton(),
                );

                const failure =
                    "AI 응답 시간이 초과되었습니다.";

                expect(
                    await screen.findByText(
                        `${failure} (${REQUEST_ID_SUFFIX})`,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByRole(
                        "heading",
                        {
                            name: "Explorer",
                            level: 2,
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        firstResponse.data.description,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByRole(
                        "heading",
                        {
                            name: "Healing",
                            level: 2,
                        },
                    ),
                ).not.toBeInTheDocument();

                expect(
                    reanalyzeButton(),
                ).toBeEnabled();

                await view.user.click(
                    reanalyzeButton(),
                );

                await waitFor(() => {
                    expect(calls).toBe(3);
                });

                const pendingButton =
                    screen.getByRole(
                        "button",
                        {
                            name:
                                LOADING_LABEL,
                        },
                    );

                expect(
                    pendingButton,
                ).toBeDisabled();

                expect(
                    screen.queryByText(
                        `${failure} (${REQUEST_ID_SUFFIX})`,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.getByRole(
                        "heading",
                        {
                            name: "Explorer",
                            level: 2,
                        },
                    ),
                ).toBeInTheDocument();

                await view.user.click(
                    pendingButton,
                );

                expect(calls).toBe(3);

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "Healing",
                            level: 2,
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByRole(
                        "heading",
                        {
                            name: "Explorer",
                            level: 2,
                        },
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.queryByText(
                        firstResponse.data.description,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.getByText(
                        nextResponse.data.description,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByText(
                        "이번 달 활동",
                    ).parentElement,
                ).toHaveTextContent(
                    "3회",
                );

                expect(
                    reanalyzeButton(),
                ).toBeEnabled();

                expect(calls).toBe(3);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );
});

describe("Post summary API client", () => {
    it(
        "validates and normalizes a successful post summary",
        async () => {
            initializeTestAuth(
                createAuthenticatedSession(),
            );

            const bodies: unknown[] = [];

            let calls = 0;

            mockServer.use(
                http.post(
                    SUMMARY_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        bodies.push(
                            await request.json(),
                        );

                        return mockJson(
                            createPostSummaryResponse(
                                " First line\r\nSecond line ",
                            ),
                        );
                    },
                ),
            );

            await expect(
                summarizePost(501),
            ).resolves.toBe(
                "First line\nSecond line",
            );

            expect(bodies).toEqual([{}]);

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );

    it.each([
        {
            name: "non-string summary",
            body: {
                message: "Invalid response",
                data: {
                    summary: 123,
                },
            },
        },
        {
            name: "four-line summary",
            body: createPostSummaryResponse(
                "line1\nline2\nline3\nline4",
            ),
        },
        {
            name: "oversized summary",
            body: createPostSummaryResponse(
                "a".repeat(501),
            ),
        },
    ])(
        "rejects a $name",
        async ({ body }) => {
            initializeTestAuth(
                createAuthenticatedSession(),
            );

            let calls = 0;

            mockServer.use(
                http.post(
                    SUMMARY_URL,
                    () => {
                        calls += 1;

                        return mockJson(body);
                    },
                ),
            );

            await expect(
                summarizePost(501),
            ).rejects.toBeInstanceOf(
                AiResponseValidationError,
            );

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});