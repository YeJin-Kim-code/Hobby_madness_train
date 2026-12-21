import { randomUUID } from "node:crypto";

import type {
    APIRequestContext,
    Locator,
    Page,
} from "@playwright/test";

import {
    test,
    expect,
    FRONTEND_URL,
    BACKEND_URL,
    installLocalNetworkGuard,
    loginAccount,
} from "../fixtures/e2e.fixture";

import {
    loginThroughUi,
    matchesApiResponse,
} from "../fixtures/auth-ui";

import type {
    DashboardData,
} from "../../../src/api/dashboard";

import type {
    MyPageData,
    MyPageStats,
} from "../../../src/api/mypage";

type Account =
    Parameters<typeof loginAccount>[1];

interface HobbyFixture {
    id: number | string;
    name: string;
}

interface CreatedEntity {
    id: number | string;
}

interface SeededActivity {
    stats: MyPageStats;
    recordTitles: string[];
    recordIds: string[];
}

const EMPTY_STATS: MyPageStats = {
    hobbyCount: 0,
    recordCount: 0,
    stampCount: 0,
    postCount: 0,
    commentCount: 0,
};

function authHeaders(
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
        ...authHeaders(accessToken),
        "Idempotency-Key": randomUUID(),
    };
}

function apiUrl(path: string): string {
    return `${BACKEND_URL}/api${path}`;
}

async function getHobbies(
    api: APIRequestContext,
    accessToken: string,
): Promise<HobbyFixture[]> {
    const response = await api.get(
        apiUrl("/hobbies"),
        {
            headers: authHeaders(accessToken),
        },
    );

    expect(response.status()).toBe(200);

    const body = await response.json();

    const hobbies =
        body.data as HobbyFixture[];

    expect(Array.isArray(hobbies)).toBe(true);
    expect(hobbies.length).toBeGreaterThanOrEqual(2);

    return hobbies;
}

async function seedActivity(
    api: APIRequestContext,
    account: Account,
    label: string,
    hobbyCount: number,
    commentCount: number,
): Promise<SeededActivity> {
    const session = await loginAccount(
        api,
        account,
    );

    const token = session.accessToken;

    const hobbies = (
        await getHobbies(api, token)
    ).slice(0, hobbyCount);

    expect(hobbies).toHaveLength(hobbyCount);

    const recordTitles: string[] = [];
    const recordIds: string[] = [];

    for (
        let index = 0;
        index < hobbies.length;
        index++
    ) {
        const hobby = hobbies[index];

        if (!hobby) {
            throw new Error(
                "Required hobby fixture missing.",
            );
        }

        const hobbyId = Number(hobby.id);

        expect(
            Number.isSafeInteger(hobbyId),
        ).toBe(true);

        expect(hobbyId).toBeGreaterThan(0);

        const pin = await api.post(
            apiUrl(`/hobbies/${hobbyId}/pin`),
            {
                headers: authHeaders(token),
            },
        );

        expect(
            [200, 201, 204],
        ).toContain(pin.status());

        const title =
            `${label} record ${index + 1}`;

        const record = await api.post(
            apiUrl("/hobby-records"),
            {
                headers: mutationHeaders(token),
                data: {
                    hobbyId,
                    title,
                    content: `${label} activity content`,
                    activityDate:
                        new Date()
                            .toISOString()
                            .slice(0, 10),
                    goalAchieved: false,
                },
            },
        );

        expect(record.status()).toBe(201);

        const body = await record.json();

        const created =
            body.data as CreatedEntity;

        expect(created.id).toBeDefined();

        recordIds.push(String(created.id));
        recordTitles.push(title);
    }

    const firstHobby = hobbies[0];

    if (!firstHobby) {
        throw new Error(
            "Post hobby fixture missing.",
        );
    }

    const post = await api.post(
        apiUrl("/posts"),
        {
            headers: mutationHeaders(token),
            data: {
                hobbyId: Number(firstHobby.id),
                title: `${label} community post`,
                content: `${label} post content`,
            },
        },
    );

    expect(post.status()).toBe(201);

    const postBody = await post.json();

    const postId = (
        postBody.data as CreatedEntity
    ).id;

    expect(postId).toBeDefined();

    for (
        let index = 0;
        index < commentCount;
        index++
    ) {
        const comment = await api.post(
            apiUrl(`/posts/${postId}/comments`),
            {
                headers: mutationHeaders(token),
                data: {
                    content:
                        `${label} comment ${index + 1}`,
                },
            },
        );

        expect(comment.status()).toBe(201);
    }

    const stamps = await api.get(
        apiUrl("/stamps"),
        {
            headers: authHeaders(token),
        },
    );

    expect(stamps.status()).toBe(200);

    const stampBody = await stamps.json();

    expect(stampBody.data)
        .toHaveLength(hobbyCount);

    for (const stamp of stampBody.data) {
        expect(stamp.stampType)
            .toBe("RECORD_CREATED");
    }

    expect(
        stampBody.data
            .map(
                (
                    stamp: {
                        record: CreatedEntity;
                    },
                ) => String(stamp.record.id),
            )
            .sort(),
    ).toEqual([...recordIds].sort());

    return {
        stats: {
            hobbyCount,
            recordCount: hobbyCount,
            stampCount: hobbyCount,
            postCount: 1,
            commentCount,
        },
        recordTitles,
        recordIds,
    };
}

async function expectStatCard(
    section: Locator,
    label: string,
    value: number,
): Promise<void> {
    const card = section
        .getByText(label, {
            exact: true,
        })
        .locator("..");

    await expect(card).toHaveCount(1);

    await expect(
        card.getByText(String(value), {
            exact: true,
        }),
    ).toBeVisible();
}

async function expectActivityRow(
    section: Locator,
    label: string,
    value: number,
): Promise<void> {
    const row = section
        .getByText(label, {
            exact: true,
        })
        .locator("../..");

    await expect(row).toHaveCount(1);

    await expect(
        row.locator("span"),
    ).toHaveText(String(value));
}

async function openDashboard(
    page: Page,
    reload = false,
): Promise<DashboardData> {
    const pending = page.waitForResponse(
        (response) =>
            matchesApiResponse(
                response,
                "GET",
                "/api/dashboard",
            ),
    );

    if (reload) {
        await page.reload();
    } else {
        await page.goto("/dashboard");
    }

    const response = await pending;

    expect(response.status()).toBe(200);

    expect(
        response.request()
            .headers()["authorization"],
    ).toMatch(/^Bearer /);

    await expect(
        page.getByRole("heading", {
            name: /안녕하세요/,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            "대시보드를 불러오는 중입니다...",
            { exact: true },
        ),
    ).toHaveCount(0);

    const body = await response.json();

    return body.data as DashboardData;
}

async function verifyDashboard(
    page: Page,
    expected: MyPageStats,
    recordTitles: string[],
    recordIds: string[],
    reload = false,
): Promise<void> {
    const data = await openDashboard(
        page,
        reload,
    );

    expect(data.stats).toEqual({
        hobbyCount: expected.hobbyCount,
        recordCount: expected.recordCount,
        stampCount: expected.stampCount,
    });

    const activities = page
        .getByRole("heading", {
            name: "나의 활동",
            exact: true,
        })
        .locator("xpath=ancestor::section[1]");

    await expectStatCard(
        activities,
        "나의 취미",
        expected.hobbyCount,
    );

    await expectStatCard(
        activities,
        "전체 기록",
        expected.recordCount,
    );

    await expectStatCard(
        activities,
        "획득 스탬프",
        expected.stampCount,
    );

    const recent = page
        .getByRole("heading", {
            name: "최근 기록",
            exact: true,
        })
        .locator("xpath=ancestor::section[1]");

    expect(
        data.recentRecords
            .map((record) => String(record.id))
            .sort(),
    ).toEqual([...recordIds].sort());

    expect(
        data.recentRecords
            .map((record) => record.title)
            .sort(),
    ).toEqual([...recordTitles].sort());

    expect(data.recentStamps)
        .toHaveLength(expected.stampCount);

    if (recordTitles.length === 0) {
        await expect(
            recent.getByText(
                "아직 작성한 기록이 없습니다.",
                { exact: true },
            ),
        ).toBeVisible();

        await expect(
            recent.getByRole("heading", {
                level: 3,
            }),
        ).toHaveCount(0);
    } else {
        await expect(
            recent.getByText(
                "아직 작성한 기록이 없습니다.",
                { exact: true },
            ),
        ).toHaveCount(0);

        const headings = recent.getByRole(
            "heading",
            {
                level: 3,
            },
        );

        await expect(headings)
            .toHaveCount(recordTitles.length);

        await expect(headings).toHaveText(
            data.recentRecords.map(
                (record) =>
                    record.title ??
                    record.content ??
                    "취미 기록",
            ),
        );

        for (const record of data.recentRecords) {
            const card = recent
                .getByRole("heading", {
                    name: record.title,
                    exact: true,
                })
                .locator("../..");

            await expect(
                card.getByText(
                    record.hobby.name,
                    { exact: true },
                ),
            ).toBeVisible();

            const date = await page.evaluate(
                (value) =>
                    new Date(value)
                        .toLocaleDateString("ko-KR"),
                record.createdAt,
            );

            await expect(
                card.getByText(date, {
                    exact: true,
                }),
            ).toBeVisible();
        }
    }

    await expect(
        recent.getByRole("link", {
            name: "전체 보기",
            exact: true,
        }),
    ).toHaveAttribute("href", "/records");

    const quickMenu = page
        .getByRole("heading", {
            name: "빠른 메뉴",
            exact: true,
        })
        .locator("xpath=ancestor::section[1]");

    await expect(
        quickMenu.getByRole("link", {
            name: "기록 작성하기",
        }),
    ).toHaveAttribute("href", "/records");

    await expect(
        quickMenu.getByRole("link", {
            name: "취미 둘러보기",
        }),
    ).toHaveAttribute("href", "/hobbies");

    await expect(
        quickMenu.getByRole("link", {
            name: "스탬프 확인하기",
        }),
    ).toHaveAttribute("href", "/stamps");
}

async function verifyMyPage(
    page: Page,
    account: Account,
    expected: MyPageStats,
    reload = false,
): Promise<void> {
    const pending = page.waitForResponse(
        (response) =>
            matchesApiResponse(
                response,
                "GET",
                "/api/mypage",
            ),
    );

    if (reload) {
        await page.reload();
    } else {
        await page.goto("/mypage");
    }

    const response = await pending;

    expect(response.status()).toBe(200);

    expect(
        response.request()
            .headers()["authorization"],
    ).toMatch(/^Bearer /);

    const body = await response.json();

    const data = body.data as MyPageData;

    expect(data.stats).toEqual(expected);

    expect(data.user.email)
        .toBe(account.email);

    expect(data.user.nickname)
        .toBe(account.nickname);

    expect(data.user).not.toHaveProperty(
        "password",
    );

    expect(data.user).not.toHaveProperty(
        "passwordHash",
    );

    expect(data.user).not.toHaveProperty(
        "accessToken",
    );

    expect(data.user).not.toHaveProperty(
        "refreshToken",
    );

    await expect(
        page.getByRole("heading", {
            name: "마이페이지",
            exact: true,
        }),
    ).toBeVisible();

    const profile = page
        .getByRole("heading", {
            name: account.nickname,
            exact: true,
        })
        .locator("xpath=ancestor::section[1]");

    await expect(
        profile.getByText(account.email, {
            exact: true,
        }),
    ).toBeVisible();

    await expectStatCard(
        profile,
        "취미",
        expected.hobbyCount,
    );

    await expectStatCard(
        profile,
        "기록",
        expected.recordCount,
    );

    await expectStatCard(
        profile,
        "스탬프",
        expected.stampCount,
    );

    const activities = page
        .getByRole("heading", {
            name: "나의 활동",
            exact: true,
        })
        .locator("xpath=ancestor::section[1]");

    await expectActivityRow(
        activities,
        "📝 작성한 게시글",
        expected.postCount,
    );

    await expectActivityRow(
        activities,
        "💬 작성한 댓글",
        expected.commentCount,
    );

    await expectActivityRow(
        activities,
        "🏆 획득한 스탬프",
        expected.stampCount,
    );

    await expectActivityRow(
        activities,
        "❤️ 관심 취미",
        expected.hobbyCount,
    );

    await expect(
        page.getByText(
            "마이페이지를 불러오는 중...",
            { exact: true },
        ),
    ).toHaveCount(0);
}

test.describe(
    "Actual Dashboard and MyPage data integration",
    () => {
        test(
            "renders zero activity statistics and empty recent records for a new user",
            async ({
                page,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await verifyDashboard(
                    page,
                    EMPTY_STATS,
                    [],
                    [],
                );

                await verifyMyPage(
                    page,
                    registeredAccount,
                    EMPTY_STATS,
                );

                await verifyMyPage(
                    page,
                    registeredAccount,
                    EMPTY_STATS,
                    true,
                );

                await verifyDashboard(
                    page,
                    EMPTY_STATS,
                    [],
                    [],
                );
            },
        );

        test(
            "renders actual persisted activity counts and recent record details",
            async ({
                page,
                api,
                registeredAccount,
            }) => {
                const seeded = await seedActivity(
                    api,
                    registeredAccount,
                    "ST852 populated",
                    2,
                    2,
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await verifyDashboard(
                    page,
                    seeded.stats,
                    seeded.recordTitles,
                    seeded.recordIds,
                );

                await verifyDashboard(
                    page,
                    seeded.stats,
                    seeded.recordTitles,
                    seeded.recordIds,
                    true,
                );

                await verifyMyPage(
                    page,
                    registeredAccount,
                    seeded.stats,
                );

                await verifyMyPage(
                    page,
                    registeredAccount,
                    seeded.stats,
                    true,
                );
            },
        );

        test(
            "isolates profile data activity counts and recent records between two users",
            async ({
                page,
                browser,
                api,
                registeredAccount,
                accountFactory,
            }) => {
                const secondAccount =
                    await accountFactory();

                const first = await seedActivity(
                    api,
                    registeredAccount,
                    "ST852 first owner",
                    2,
                    2,
                );

                const second = await seedActivity(
                    api,
                    secondAccount,
                    "ST852 second owner",
                    1,
                    1,
                );

                const secondContext =
                    await browser.newContext({
                        baseURL: FRONTEND_URL,
                        serviceWorkers: "block",
                    });

                try {
                    await installLocalNetworkGuard(
                        secondContext,
                    );

                    const secondPage =
                        await secondContext.newPage();

                    await loginThroughUi(
                        page,
                        registeredAccount,
                    );

                    await loginThroughUi(
                        secondPage,
                        secondAccount,
                    );

                    await verifyDashboard(
                        page,
                        first.stats,
                        first.recordTitles,
                        first.recordIds,
                    );

                    await verifyDashboard(
                        secondPage,
                        second.stats,
                        second.recordTitles,
                        second.recordIds,
                    );

                    for (
                        const title
                        of second.recordTitles
                    ) {
                        await expect(
                            page.getByRole(
                                "heading",
                                {
                                    name: title,
                                    exact: true,
                                },
                            ),
                        ).toHaveCount(0);
                    }

                    for (
                        const title
                        of first.recordTitles
                    ) {
                        await expect(
                            secondPage.getByRole(
                                "heading",
                                {
                                    name: title,
                                    exact: true,
                                },
                            ),
                        ).toHaveCount(0);
                    }

                    await verifyMyPage(
                        page,
                        registeredAccount,
                        first.stats,
                    );

                    await verifyMyPage(
                        secondPage,
                        secondAccount,
                        second.stats,
                    );

                    await expect(
                        page.getByText(
                            secondAccount.email,
                            { exact: true },
                        ),
                    ).toHaveCount(0);

                    await expect(
                        secondPage.getByText(
                            registeredAccount.email,
                            { exact: true },
                        ),
                    ).toHaveCount(0);

                    await verifyMyPage(
                        page,
                        registeredAccount,
                        first.stats,
                        true,
                    );

                    await verifyMyPage(
                        secondPage,
                        secondAccount,
                        second.stats,
                        true,
                    );
                } finally {
                    await secondContext.close();
                }
            },
        );
    },
);