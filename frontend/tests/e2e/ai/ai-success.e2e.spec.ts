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

type EntityId = number | string;

interface Hobby {
    id: EntityId;
    name: string;
}

interface PostView {
    id: EntityId;
    title: string;
    content: string;
}

interface RecordView {
    id: EntityId;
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

const ANALYSIS_DESCRIPTION =
    /^새로운 취미를 탐색하는 성향입니다\. 검증 번호 [1-9]\d*\.$/;

const SUMMARY_PATTERN =
    /^취미 활동을 완료했습니다\. 검증 번호 [1-9]\d*\.$/;

function authorization(
    accessToken: string,
): Record<string, string> {
    return {
        Authorization: `Bearer ${accessToken}`,
    };
}

function mutationHeaders(
    accessToken: string,
): Record<string, string> {
    return {
        ...authorization(accessToken),
        "Idempotency-Key": randomUUID(),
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
        message?: unknown;
        data?: T;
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

    expect(Number(hobby.id)).toBeGreaterThan(0);

    return hobby;
}

async function createRecord(
    api: APIRequestContext,
    token: string,
    hobby: Hobby,
    title: string,
): Promise<RecordView> {
    const response = await api.post(
        `${BACKEND_URL}/api/hobby-records`,
        {
            headers: mutationHeaders(token),
            data: {
                hobbyId: Number(hobby.id),
                title,
                content:
                    `Synthetic AI activity - ${title}`,
                activityDate:
                    new Date().toISOString().slice(0, 10),
                goalAchieved: false,
            },
        },
    );

    expect(response.status()).toBe(201);

    const record =
        await readData<RecordView>(
            response,
        );

    expect(
        String(record.id),
    ).toMatch(/^[1-9]\d*$/);

    return record;
}

async function requestSummary(
    api: APIRequestContext,
    token: string,
    postId: EntityId,
): Promise<string> {
    const response = await api.post(
        `${BACKEND_URL}/api/ai/posts/${postId}/summary`,
        {
            headers: authorization(token),
            data: {},
        },
    );

    expect(response.status()).toBe(200);

    const result =
        await readData<{
            summary: string;
        }>(response);

    expect(result.summary).toMatch(
        SUMMARY_PATTERN,
    );

    expect(result.summary.length)
        .toBeLessThanOrEqual(500);

    expect(
        result.summary.split(/\r?\n/).length,
    ).toBeLessThanOrEqual(3);

    return result.summary;
}

function expectAnalysis(
    analysis: AnalysisData,
    hobby: Hobby,
    count: number,
): void {
    expect(analysis.type).toBe("Explorer");

    expect(analysis.description).toMatch(
        ANALYSIS_DESCRIPTION,
    );

    expect(analysis.sampledRecordCount)
        .toBe(count);

    expect(analysis.stats).toEqual({
        totalRecords: count,
        mostActiveHobby: hobby.name,
        thisMonthCount: count,
    });
}

async function expectAnalysisUi(
    page: Page,
    analysis: AnalysisData,
): Promise<void> {
    await expect(
        page.getByRole("heading", {
            name: analysis.type,
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            analysis.description,
            { exact: true },
        ),
    ).toBeVisible();

    await expect(
        page.getByRole("heading", {
            name:
                "새로운 취미를 찾아다니는 탐험형",
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByRole("heading", {
            name: "AI가 발견한 특징",
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            "🧭 새로운 취미를 경험하는 것을 좋아해요.",
            { exact: true },
        ),
    ).toBeVisible();

    await expect(
        page.getByText(
            "총 기록",
            { exact: true },
        ).locator("..").locator("p").last(),
    ).toHaveText(
        String(analysis.stats.totalRecords),
    );

    await expect(
        page.getByText(
            "가장 많이 한 취미",
            { exact: true },
        ).locator("..").locator("p").last(),
    ).toHaveText(
        analysis.stats.mostActiveHobby,
    );

    await expect(
        page.getByText(
            "이번 달 활동",
            { exact: true },
        ).locator("..").locator("p").last(),
    ).toHaveText(
        `${analysis.stats.thisMonthCount}회`,
    );

    await expect(
        page.getByRole("button", {
            name: "내 취미 다시 분석하기",
            exact: true,
        }),
    ).toBeEnabled();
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

async function analyzeThroughUi(
    page: Page,
    reanalysis = false,
): Promise<AnalysisData> {
    const pending = page.waitForResponse(
        response => matchesApiResponse(
            response,
            "POST",
            ANALYSIS_PATH,
        ),
    );

    await page.getByRole("button", {
        name: reanalysis
            ? "내 취미 다시 분석하기"
            : "내 취미 분석하기",
        exact: true,
    }).click();

    const response: Response =
        await pending;

    expect(response.status()).toBe(200);

    expect(
        response.request().postDataJSON(),
    ).toEqual({});

    expect(
        response.request()
            .headers()["authorization"],
    ).toMatch(/^Bearer\s+\S+$/);

    const analysis =
        await readData<AnalysisData>(
            response,
        );

    await expectAnalysisUi(
        page,
        analysis,
    );

    return analysis;
}

async function analyzeThroughApi(
    api: APIRequestContext,
    token: string,
): Promise<AnalysisData> {
    const response = await api.post(
        `${BACKEND_URL}${ANALYSIS_PATH}`,
        {
            headers: authorization(token),
            data: {},
        },
    );

    expect(response.status()).toBe(200);

    return readData<AnalysisData>(
        response,
    );
}

test.describe(
    "Actual AI application with deterministic provider",
    () => {
        test(
            "generates a real post summary and invalidates its cache when the source changes",
            async ({
                api,
                registeredAccount,
                accountFactory,
            }) => {
                const otherAccount =
                    await accountFactory();

                const owner = await loginAccount(
                    api,
                    registeredAccount,
                );

                const other = await loginAccount(
                    api,
                    otherAccount,
                );

                const hobby = await getHobby(
                    api,
                    owner.accessToken,
                );

                const input = {
                    hobbyId: Number(hobby.id),
                    title: "ST849 original summary post",
                    content:
                        "Synthetic hobby summary source.",
                };

                const createdResponse =
                    await api.post(
                        `${BACKEND_URL}/api/posts`,
                        {
                            headers:
                                mutationHeaders(
                                    owner.accessToken,
                                ),
                            data: input,
                        },
                    );

                expect(
                    createdResponse.status(),
                ).toBe(201);

                const post =
                    await readData<PostView>(
                        createdResponse,
                    );

                const first = await requestSummary(
                    api,
                    owner.accessToken,
                    post.id,
                );

                const cached = await requestSummary(
                    api,
                    owner.accessToken,
                    post.id,
                );

                expect(cached).toBe(first);

                const sharedCache =
                    await requestSummary(
                        api,
                        other.accessToken,
                        post.id,
                    );

                expect(sharedCache).toBe(first);

                const changed = {
                    ...input,
                    title: "ST849 updated summary post",
                    content:
                        "New synthetic hobby summary source.",
                };

                const updated = await api.put(
                    `${BACKEND_URL}/api/posts/${post.id}`,
                    {
                        headers:
                            mutationHeaders(
                                owner.accessToken,
                            ),
                        data: changed,
                    },
                );

                expect(updated.ok()).toBe(true);

                const regenerated =
                    await requestSummary(
                        api,
                        owner.accessToken,
                        post.id,
                    );

                // The mock produces a different generation
                // number for each actual provider invocation.

                expect(regenerated).not.toBe(first);

                expect(
                    await requestSummary(
                        api,
                        owner.accessToken,
                        post.id,
                    ),
                ).toBe(regenerated);

                const persisted =
                    await readData<PostView>(
                        await api.get(
                            `${BACKEND_URL}/api/posts/${post.id}`,
                            {
                                headers:
                                    authorization(
                                        owner.accessToken,
                                    ),
                            },
                        ),
                    );

                expect(
                    String(persisted.id),
                ).toBe(String(post.id));

                expect(persisted.title)
                    .toBe(changed.title);

                expect(persisted.content)
                    .toBe(changed.content);
            },
        );

        test(
            "renders the actual hobby analysis and reuses its cached result",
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
                    "ST849 initial analysis record",
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openAiPage(page);

                const first =
                    await analyzeThroughUi(page);

                expectAnalysis(
                    first,
                    hobby,
                    1,
                );

                const cached =
                    await analyzeThroughUi(
                        page,
                        true,
                    );

                expect(cached).toEqual(first);

                await page.reload();

                await expect(
                    page.getByRole("heading", {
                        name: "아직 분석 결과가 없습니다.",
                        exact: true,
                    }),
                ).toBeVisible();

                const afterReload =
                    await analyzeThroughUi(page);

                expect(afterReload).toEqual(first);

                await expectAnalysisUi(
                    page,
                    afterReload,
                );
            },
        );

        test(
            "regenerates hobby analysis after record revision changes and isolates another user's cache",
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

                await createRecord(
                    api,
                    owner.accessToken,
                    hobby,
                    "ST849 owner first record",
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openAiPage(page);

                const initial =
                    await analyzeThroughUi(page);

                expectAnalysis(
                    initial,
                    hobby,
                    1,
                );

                await createRecord(
                    api,
                    owner.accessToken,
                    hobby,
                    "ST849 owner second record",
                );

                const regenerated =
                    await analyzeThroughUi(
                        page,
                        true,
                    );

                expectAnalysis(
                    regenerated,
                    hobby,
                    2,
                );

                expect(
                    regenerated.description,
                ).not.toBe(
                    initial.description,
                );

                const oldDescription =
                    page.getByText(
                        initial.description,
                        { exact: true },
                    );

                await expect(
                    oldDescription,
                ).toHaveCount(0);

                const ownerCached =
                    await analyzeThroughUi(
                        page,
                        true,
                    );

                expect(ownerCached)
                    .toEqual(regenerated);

                await createRecord(
                    api,
                    other.accessToken,
                    hobby,
                    "ST849 independent user record",
                );

                const independent =
                    await analyzeThroughApi(
                        api,
                        other.accessToken,
                    );

                expectAnalysis(
                    independent,
                    hobby,
                    1,
                );

                expect(
                    independent.description,
                ).not.toBe(
                    regenerated.description,
                );

                const otherCached =
                    await analyzeThroughApi(
                        api,
                        other.accessToken,
                    );

                expect(otherCached)
                    .toEqual(independent);

                const ownerAfterOther =
                    await analyzeThroughUi(
                        page,
                        true,
                    );

                expect(ownerAfterOther)
                    .toEqual(regenerated);

                expectAnalysis(
                    ownerAfterOther,
                    hobby,
                    2,
                );

                await expectAnalysisUi(
                    page,
                    ownerAfterOther,
                );
            },
        );
    },
);