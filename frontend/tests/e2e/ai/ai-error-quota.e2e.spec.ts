import { randomUUID } from "node:crypto";

import type {
    APIRequestContext,
    Page,
    Response,
} from "@playwright/test";

import {
    test,
    expect,
    BACKEND_URL,
    loginAccount,
} from "../fixtures/e2e.fixture";

import {
    loginThroughUi,
    matchesApiResponse,
} from "../fixtures/auth-ui";

interface Hobby {
    id: number | string;
    name: string;
}

interface AnalysisData {
    type: string;
    description: string;
    sampledRecordCount: number;
    stats: {
        totalRecords: number;
        mostActiveHobby: string;
        thisMonthCount: number;
    };
}

const ANALYSIS_PATH =
    "/api/ai/me/hobby-analysis";

const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const VALID_DESCRIPTION =
    /^새로운 취미를 탐색하는 성향입니다\. 검증 번호 [1-9]\d*\.$/;

const DAILY_ANALYSIS_LIMIT = 5;

function authorization(
    token: string,
): Record<string, string> {
    return {
        Authorization: `Bearer ${token}`,
    };
}

async function readData<T>(
    response: {
        ok(): boolean;
        json(): Promise<unknown>;
    },
): Promise<T> {
    expect(response.ok()).toBe(true);

    const body = await response.json() as {
        data?: T;
        message?: unknown;
    };

    expect(typeof body.message).toBe("string");
    expect(body.data).toBeDefined();

    return body.data as T;
}

async function getHobby(
    api: APIRequestContext,
    token: string,
): Promise<Hobby> {
    const response = await api.get(
        `${BACKEND_URL}/api/hobbies`,
        {
            headers: authorization(token),
        },
    );

    const hobbies =
        await readData<Hobby[]>(response);

    const hobby = hobbies[0];

    if (!hobby) {
        throw new Error(
            "Seed hobby not available",
        );
    }

    expect(
        Number.isSafeInteger(Number(hobby.id)),
    ).toBe(true);

    expect(Number(hobby.id))
        .toBeGreaterThan(0);

    return hobby;
}

async function createRecord(
    api: APIRequestContext,
    token: string,
    hobby: Hobby,
    marker: string,
): Promise<void> {
    const response = await api.post(
        `${BACKEND_URL}/api/hobby-records`,
        {
            headers: {
                ...authorization(token),
                "Idempotency-Key": randomUUID(),
            },
            data: {
                hobbyId: Number(hobby.id),
                title: marker,
                content:
                    `Synthetic E2E activity ${marker}`,
                activityDate:
                    new Date()
                        .toISOString()
                        .slice(0, 10),
                goalAchieved: false,
            },
        },
    );

    expect(response.status())
        .toBe(201);
}

function createFaultMarker(
    type: "TIMEOUT" | "PROVIDER" | "FORMAT",
): string {
    return `ST850_${type}_${randomUUID().slice(0, 8)}`;
}

async function openAiPage(
    page: Page,
): Promise<void> {
    await page.goto("/ai");

    await expect(
        page.getByRole("heading", {
            name: "AI 취미 분석",
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByRole("heading", {
            name: "아직 분석 결과가 없습니다.",
            exact: true,
        }),
    ).toBeVisible();
}

function analysisButton(
    page: Page,
    hasResult: boolean,
) {
    return page.getByRole("button", {
        name: hasResult
            ? "내 취미 다시 분석하기"
            : "내 취미 분석하기",
        exact: true,
    });
}

async function submitAnalysis(
    page: Page,
    hasResult: boolean,
): Promise<Response> {
    const pending = page.waitForResponse(
        response => matchesApiResponse(
            response,
            "POST",
            ANALYSIS_PATH,
        ),
    );

    await analysisButton(
        page,
        hasResult,
    ).click();

    const response = await pending;

    expect(
        response.request().postDataJSON(),
    ).toEqual({});

    expect(
        response.request()
            .headers()["authorization"],
    ).toMatch(/^Bearer\s+\S+$/);

    return response;
}

async function expectAnalysisUi(
    page: Page,
    data: AnalysisData,
): Promise<void> {
    await expect(
        page.getByRole("heading", {
            name: data.type,
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            data.description,
            { exact: true },
        ),
    ).toBeVisible();

    await expect(
        page.getByText(
            "총 기록",
            { exact: true },
        ).locator("..").locator("p").last(),
    ).toHaveText(
        String(data.stats.totalRecords),
    );

    await expect(
        page.getByText(
            "가장 많이 한 취미",
            { exact: true },
        ).locator("..").locator("p").last(),
    ).toHaveText(
        data.stats.mostActiveHobby,
    );

    await expect(
        analysisButton(page, true),
    ).toBeEnabled();

    await expect(
        page.getByRole("button", {
            name: "AI가 분석 중...",
            exact: true,
        }),
    ).toHaveCount(0);
}

async function expectSuccess(
    page: Page,
    hobby: Hobby,
    count: number,
    hasResult: boolean,
): Promise<AnalysisData> {
    const response = await submitAnalysis(
        page,
        hasResult,
    );

    expect(response.status()).toBe(200);

    const data =
        await readData<AnalysisData>(
            response,
        );

    expect(data.type).toBe("Explorer");

    expect(data.description).toMatch(
        VALID_DESCRIPTION,
    );

    expect(data.sampledRecordCount)
        .toBe(count);

    expect(data.stats).toEqual({
        totalRecords: count,
        mostActiveHobby: hobby.name,
        thisMonthCount: count,
    });

    await expectAnalysisUi(
        page,
        data,
    );

    return data;
}

async function expectFailure(
    page: Page,
    status: number,
    code: string,
    publicMessage: string,
    hasResult: boolean,
): Promise<string> {
    const response = await submitAnalysis(
        page,
        hasResult,
    );

    expect(response.status()).toBe(status);

    const body = await response.json();

    expect(
        body.error?.code ?? body.code,
    ).toBe(code);

    expect(body.success).toBe(false);

    expect(body.data).toBeUndefined();

    const requestId =
        response.headers()["x-request-id"];

    expect(requestId).toMatch(UUID_V4);

    const visibleMessage =
        `${publicMessage} (오류 추적 ID: ${requestId})`;

    await expect(
        page.getByText(
            visibleMessage,
            { exact: true },
        ),
    ).toHaveCount(1);

    await expect(
        page.getByText(
            visibleMessage,
            { exact: true },
        ),
    ).toBeVisible();

    await expect(
        analysisButton(
            page,
            hasResult,
        ),
    ).toBeEnabled();

    await expect(
        page.getByRole("button", {
            name: "AI가 분석 중...",
            exact: true,
        }),
    ).toHaveCount(0);

    await expect(
        page.getByText(
            /synthetic-e2e-key-not-valid-for-groq/,
        ),
    ).toHaveCount(0);

    await expect(
        page.getByText(
            /Invalid synthetic response/,
        ),
    ).toHaveCount(0);

    return visibleMessage;
}

async function expectErrorCleared(
    page: Page,
    message: string,
): Promise<void> {
    await expect(
        page.getByText(
            message,
            { exact: true },
        ),
    ).toHaveCount(0);
}

test.describe(
    "Actual AI error handling and quota UI",
    () => {
        test(
            "shows the real no-record error and recovers after creating a hobby record",
            async ({
                page,
                api,
                registeredAccount,
            }) => {
                const session =
                    await loginAccount(
                        api,
                        registeredAccount,
                    );

                const hobby = await getHobby(
                    api,
                    session.accessToken,
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openAiPage(page);

                const message =
                    await expectFailure(
                        page,
                        404,
                        "HOBBY_RECORD_NOT_FOUND",
                        "분석할 취미 기록이 없습니다.",
                        false,
                    );

                await expect(
                    page.getByRole("heading", {
                        name: "아직 분석 결과가 없습니다.",
                        exact: true,
                    }),
                ).toBeVisible();

                await expect(
                    page.getByRole("heading", {
                        name: "Explorer",
                        exact: true,
                    }),
                ).toHaveCount(0);

                await createRecord(
                    api,
                    session.accessToken,
                    hobby,
                    "ST850 recovery record",
                );

                await expectSuccess(
                    page,
                    hobby,
                    1,
                    false,
                );

                await expectErrorCleared(
                    page,
                    message,
                );
            },
        );

        test(
            "preserves the previous result during a provider timeout and recovers on retry",
            async ({
                page,
                api,
                registeredAccount,
            }) => {
                const session =
                    await loginAccount(
                        api,
                        registeredAccount,
                    );

                const hobby = await getHobby(
                    api,
                    session.accessToken,
                );

                await createRecord(
                    api,
                    session.accessToken,
                    hobby,
                    "ST850 timeout baseline",
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openAiPage(page);

                const initial =
                    await expectSuccess(
                        page,
                        hobby,
                        1,
                        false,
                    );

                await createRecord(
                    api,
                    session.accessToken,
                    hobby,
                    createFaultMarker("TIMEOUT"),
                );

                const message =
                    await expectFailure(
                        page,
                        504,
                        "AI_TIMEOUT",
                        "AI 응답 시간이 초과되었습니다.",
                        true,
                    );

                // Failure must not replace the last
                // successfully rendered analysis.

                await expectAnalysisUi(
                    page,
                    initial,
                );

                const recovered =
                    await expectSuccess(
                        page,
                        hobby,
                        2,
                        true,
                    );

                expect(
                    recovered.description,
                ).not.toBe(
                    initial.description,
                );

                await expectErrorCleared(
                    page,
                    message,
                );

                await expect(
                    page.getByText(
                        initial.description,
                        { exact: true },
                    ),
                ).toHaveCount(0);

                const cached =
                    await expectSuccess(
                        page,
                        hobby,
                        2,
                        true,
                    );

                expect(cached)
                    .toEqual(recovered);
            },
        );

        test(
            "handles provider errors and invalid AI output without displaying unsafe results",
            async ({
                page,
                api,
                registeredAccount,
            }) => {
                const session =
                    await loginAccount(
                        api,
                        registeredAccount,
                    );

                const hobby = await getHobby(
                    api,
                    session.accessToken,
                );

                await createRecord(
                    api,
                    session.accessToken,
                    hobby,
                    createFaultMarker("PROVIDER"),
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openAiPage(page);

                const providerError =
                    await expectFailure(
                        page,
                        502,
                        "AI_PROVIDER_ERROR",
                        "AI 서비스 오류가 발생했습니다.",
                        false,
                    );

                await expect(
                    page.getByRole("heading", {
                        name: "아직 분석 결과가 없습니다.",
                        exact: true,
                    }),
                ).toBeVisible();

                const first =
                    await expectSuccess(
                        page,
                        hobby,
                        1,
                        false,
                    );

                await expectErrorCleared(
                    page,
                    providerError,
                );

                await createRecord(
                    api,
                    session.accessToken,
                    hobby,
                    createFaultMarker("FORMAT"),
                );

                const formatError =
                    await expectFailure(
                        page,
                        502,
                        "AI_RESPONSE_FORMAT_INVALID",
                        "AI 응답 형식이 올바르지 않습니다.",
                        true,
                    );

                await expect(
                    page.getByText(
                        "INVALID_E2E_TYPE",
                        { exact: true },
                    ),
                ).toHaveCount(0);

                await expectAnalysisUi(
                    page,
                    first,
                );

                const recovered =
                    await expectSuccess(
                        page,
                        hobby,
                        2,
                        true,
                    );

                expect(
                    recovered.description,
                ).not.toBe(first.description);

                await expectErrorCleared(
                    page,
                    formatError,
                );
            },
        );

        test(
            "enforces the real five-analysis daily quota while allowing cache hits and independent users",
            async ({
                page,
                api,
                registeredAccount,
                accountFactory,
            }) => {
                const otherAccount =
                    await accountFactory();

                const owner =
                    await loginAccount(
                        api,
                        registeredAccount,
                    );

                const other =
                    await loginAccount(
                        api,
                        otherAccount,
                    );

                const hobby = await getHobby(
                    api,
                    owner.accessToken,
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openAiPage(page);

                const results: AnalysisData[] = [];

                // Each new record changes the revision.
                // Each analysis must miss the old cache and
                // consume a real daily quota reservation.

                for (
                    let count = 1;
                    count <= DAILY_ANALYSIS_LIMIT;
                    count++
                ) {
                    await createRecord(
                        api,
                        owner.accessToken,
                        hobby,
                        `ST850 quota record ${count}`,
                    );

                    const result =
                        await expectSuccess(
                            page,
                            hobby,
                            count,
                            count > 1,
                        );

                    results.push(result);
                }

                expect(
                    new Set(
                        results.map(
                            result =>
                                result.description,
                        ),
                    ).size,
                ).toBe(DAILY_ANALYSIS_LIMIT);

                const last =
                    results[results.length - 1];

                if (!last) {
                    throw new Error(
                        "Last successful result missing",
                    );
                }

                // Cache hits remain available after the
                // user's daily generation quota is exhausted.

                const cached =
                    await expectSuccess(
                        page,
                        hobby,
                        DAILY_ANALYSIS_LIMIT,
                        true,
                    );

                expect(cached).toEqual(last);

                await createRecord(
                    api,
                    owner.accessToken,
                    hobby,
                    "ST850 sixth quota record",
                );

                const quotaMessage =
                    await expectFailure(
                        page,
                        429,
                        "AI_RATE_LIMIT_EXCEEDED",
                        "AI 사용량 한도에 도달했습니다.",
                        true,
                    );

                await expectAnalysisUi(
                    page,
                    last,
                );

                await expect(
                    page.getByText(
                        quotaMessage,
                        { exact: true },
                    ),
                ).toBeVisible();

                const repeatedQuotaMessage =
                    await expectFailure(
                        page,
                        429,
                        "AI_RATE_LIMIT_EXCEEDED",
                        "AI 사용량 한도에 도달했습니다.",
                        true,
                    );

                expect(
                    repeatedQuotaMessage,
                ).not.toBe(quotaMessage);

                await expectErrorCleared(
                    page,
                    quotaMessage,
                );

                await expectAnalysisUi(
                    page,
                    last,
                );

                // Another user's quota must remain available.

                await createRecord(
                    api,
                    other.accessToken,
                    hobby,
                    "ST850 independent quota record",
                );

                const otherResponse =
                    await api.post(
                        `${BACKEND_URL}${ANALYSIS_PATH}`,
                        {
                            headers: authorization(
                                other.accessToken,
                            ),
                            data: {},
                        },
                    );

                expect(
                    otherResponse.status(),
                ).toBe(200);

                const otherResult =
                    await readData<AnalysisData>(
                        otherResponse,
                    );

                expect(
                    otherResult.stats.totalRecords,
                ).toBe(1);

                expect(
                    otherResult.sampledRecordCount,
                ).toBe(1);

                expect(
                    otherResult.description,
                ).toMatch(VALID_DESCRIPTION);

                expect(
                    otherResult.description,
                ).not.toBe(last.description);

                await expectAnalysisUi(
                    page,
                    last,
                );

                await expect(
                    page.getByText(
                        repeatedQuotaMessage,
                        { exact: true },
                    ),
                ).toBeVisible();
            },
        );
    },
);