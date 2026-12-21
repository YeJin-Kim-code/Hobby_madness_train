import type {
    Page,
    Response,
} from "@playwright/test";

import {
    test,
    expect,
    FRONTEND_URL,
    installLocalNetworkGuard,
} from "../fixtures/e2e.fixture";

import {
    loginThroughUi,
    matchesApiResponse,
} from "../fixtures/auth-ui";

interface Hobby {
    id: number | string;
    name: string;
}

interface RecordView {
    id: number;
    title: string;
    content: string;
    activityDate: string;
    goalAchieved: boolean;
    hobby: Hobby;
}

interface StampView {
    id: number;
    stampType: "RECORD_CREATED" | "GOAL_ACHIEVED";
    hobby: Hobby;
    record: {
        id: number;
        title?: string;
    };
}

interface RecordInput {
    hobbyId: number;
    title: string;
    content: string;
    activityDate: string;
    goalAchieved: boolean;
}

interface StampState {
    stamps: StampView[];
    summary: Record<string, number>;
}

const RECORD_PATH = "/api/hobby-records";
const HOBBY_PATH = "/api/hobbies";
const STAMP_PATH = "/api/stamps";
const SUMMARY_PATH = "/api/stamps/summary";

const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function readData<T>(
    response: Response,
): Promise<T> {
    expect(response.ok()).toBe(true);

    const body = await response.json();

    expect(body.data).toBeDefined();

    return body.data as T;
}

function waitForApi(
    page: Page,
    method: string,
    pathname: string,
): Promise<Response> {
    return page.waitForResponse(
        response => matchesApiResponse(
            response,
            method,
            pathname,
        ),
    );
}

async function openRecords(
    page: Page,
    reload = false,
): Promise<{
    records: RecordView[];
    hobbies: Hobby[];
}> {
    const recordsResponse = waitForApi(
        page,
        "GET",
        RECORD_PATH,
    );

    const hobbiesResponse = waitForApi(
        page,
        "GET",
        HOBBY_PATH,
    );

    if (reload) {
        await page.reload();
    } else {
        await page.goto("/records");
    }

    const [records, hobbies] = await Promise.all([
        recordsResponse.then(
            response => readData<RecordView[]>(response),
        ),
        hobbiesResponse.then(
            response => readData<Hobby[]>(response),
        ),
    ]);

    await expect(
        page.getByRole("heading", {
            name: "취미 기록",
            exact: true,
            level: 1,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            `총 ${records.length}개`,
            { exact: true },
        ),
    ).toBeVisible();

    expect(hobbies.length).toBeGreaterThan(0);

    return {
        records,
        hobbies,
    };
}

async function openStamps(
    page: Page,
    reload = false,
): Promise<StampState> {
    const stampsResponse = waitForApi(
        page,
        "GET",
        STAMP_PATH,
    );

    const summaryResponse = waitForApi(
        page,
        "GET",
        SUMMARY_PATH,
    );

    if (reload) {
        await page.reload();
    } else {
        await page.goto("/stamps");
    }

    const [stamps, summary] = await Promise.all([
        stampsResponse.then(
            response => readData<StampView[]>(response),
        ),
        summaryResponse.then(
            response => readData<Record<string, number>>(
                response,
            ),
        ),
    ]);

    await expect(
        page.getByRole("heading", {
            name: "나의 스탬프",
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            "획득한 스탬프",
            { exact: true },
        ).filter({
            hasNot: page.locator("h2"),
        }).and(page.locator("p")).locator(".."),
    ).toContainText(
        new RegExp(`${stamps.length}\\s*개`),
    );

    await expect(
        page.getByText(
            "활동한 취미",
            { exact: true },
        ).locator(".."),
    ).toContainText(
        new RegExp(
            `${Object.keys(summary).length}\\s*개`,
        ),
    );

    expect(
        Object.values(summary).reduce(
            (total, count) => total + count,
            0,
        ),
    ).toBe(stamps.length);

    expect(
        new Set(stamps.map(stamp => stamp.id)).size,
    ).toBe(stamps.length);

    const expectedSummary: Record<string, number> = {};

    for (const stamp of stamps) {
        const name = stamp.hobby.name;

        expectedSummary[name] =
            (expectedSummary[name] ?? 0) + 1;
    }

    expect(summary).toEqual(expectedSummary);

    const recordCount = stamps.filter(
        stamp => stamp.stampType === "RECORD_CREATED",
    ).length;

    const goalCount = stamps.filter(
        stamp => stamp.stampType === "GOAL_ACHIEVED",
    ).length;

    expect(recordCount + goalCount).toBe(stamps.length);

    await expect(
        page.getByRole("heading", {
            name: "취미 기록",
            exact: true,
            level: 3,
        }),
    ).toHaveCount(recordCount);

    await expect(
        page.getByRole("heading", {
            name: "목표 달성",
            exact: true,
            level: 3,
        }),
    ).toHaveCount(goalCount);

    await expect(
        page.getByText(
            "획득 완료",
            { exact: true },
        ),
    ).toHaveCount(stamps.length);

    return {
        stamps,
        summary,
    };
}

async function createRecordThroughUi(
    page: Page,
    hobby: Hobby,
    title: string,
    goalAchieved: boolean,
): Promise<RecordView> {
    const form = page.locator("form").filter({
        has: page.getByRole("heading", {
            name: "오늘의 취미 기록",
        }),
    });

    const dateInput = form.getByLabel("활동 날짜");
    const activityDate = await dateInput.inputValue();

    expect(activityDate).toMatch(
        /^\d{4}-\d{2}-\d{2}$/,
    );

    expect(Number.isSafeInteger(Number(hobby.id))).toBe(true);
    expect(Number(hobby.id)).toBeGreaterThan(0);

    const input: RecordInput = {
        hobbyId: Number(hobby.id),
        title,
        content: `Synthetic E2E content - ${title}`,
        activityDate,
        goalAchieved,
    };

    await form.getByLabel(
        "취미",
        { exact: true },
    ).selectOption(String(hobby.id));

    await form.getByLabel(
        "제목",
        { exact: true },
    ).fill(input.title);

    await form.getByLabel(
        "기록",
        { exact: true },
    ).fill(input.content);

    await form.getByRole("checkbox").setChecked(
        goalAchieved,
    );

    const pending = waitForApi(
        page,
        "POST",
        RECORD_PATH,
    );

    await form.getByRole("button", {
        name: "기록 추가",
        exact: true,
    }).click();

    const response = await pending;

    expect(response.status()).toBe(201);

    expect(
        response.request().postDataJSON(),
    ).toEqual(input);

    expect(
        response.request().headers()["idempotency-key"],
    ).toMatch(UUID_V4);

    const record = await readData<RecordView>(
        response,
    );

    expect(String(record.id)).toMatch(/^[1-9][0-9]*$/);
    expect(record.title).toBe(input.title);
    expect(record.content).toBe(input.content);
    expect(record.activityDate).toBe(input.activityDate);
    expect(record.goalAchieved).toBe(goalAchieved);
    expect(String(record.hobby.id)).toBe(String(hobby.id));
    expect(record.hobby.name).toBe(hobby.name);

    await expectRecordCard(page, record);

    await expect(
        form.getByLabel("제목", { exact: true }),
    ).toHaveValue("");

    await expect(
        form.getByLabel("기록", { exact: true }),
    ).toHaveValue("");

    await expect(
        form.getByRole("checkbox"),
    ).not.toBeChecked();

    await expect(
        form.getByRole("button", {
            name: "기록 추가",
            exact: true,
        }),
    ).toBeEnabled();

    return record;
}

async function expectRecordCard(
    page: Page,
    record: RecordView,
): Promise<void> {
    const card = page.getByRole("article").filter({
        has: page.getByRole("heading", {
            name: record.title,
            exact: true,
        }),
    });

    await expect(card).toHaveCount(1);
    await expect(card).toBeVisible();

    await expect(card).toContainText(
        record.hobby.name,
    );

    await expect(card).toContainText(
        record.content,
    );

    await expect(card).toContainText(
        record.goalAchieved
            ? "목표 달성"
            : "취미 기록 완료",
    );

    const formattedDate = new Date(
        `${record.activityDate}T00:00:00`,
    ).toLocaleDateString("ko-KR");

    await expect(card).toContainText(
        formattedDate,
    );
}

function expectRecordStamps(
    state: StampState,
    record: RecordView,
): StampView[] {
    const matching = state.stamps.filter(
        stamp => String(stamp.record.id) === String(record.id),
    );

    expect(matching.length).toBeGreaterThan(0);

    for (const stamp of matching) {
        expect(String(stamp.hobby.id)).toBe(String(record.hobby.id));
        expect(stamp.hobby.name).toBe(record.hobby.name);
    }

    const types = matching.map(
        stamp => stamp.stampType,
    );

    // A record must not receive duplicate stamps
    // of the same type.

    expect(new Set(types).size).toBe(types.length);

    if (record.goalAchieved) {
        expect(types).toContain("GOAL_ACHIEVED");
    } else {
        expect(types).toEqual(["RECORD_CREATED"]);
    }

    return matching;
}

test.describe(
    "Actual hobby record creation and stamp awarding",
    () => {
        test(
            "creates a normal record and persists its earned stamp",
            async ({ page, registeredAccount }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const initialStamps = await openStamps(
                    page,
                );

                expect(initialStamps.stamps).toEqual([]);
                expect(initialStamps.summary).toEqual({});

                const initial = await openRecords(page);

                expect(initial.records).toEqual([]);

                const hobby = initial.hobbies[0];

                if (!hobby) {
                    throw new Error(
                        "Seed hobby not available",
                    );
                }

                const created = await createRecordThroughUi(
                    page,
                    hobby,
                    "ST846 normal record",
                    false,
                );

                const persisted = await openRecords(
                    page,
                    true,
                );

                expect(persisted.records).toHaveLength(1);

                expect(persisted.records[0]).toMatchObject({
                    id: created.id,
                    title: created.title,
                    content: created.content,
                    activityDate: created.activityDate,
                    goalAchieved: false,
                });

                await expectRecordCard(
                    page,
                    created,
                );

                const earned = await openStamps(page);

                expect(earned.stamps).toHaveLength(1);

                expectRecordStamps(earned, created);

                expect(earned.summary).toEqual({
                    [hobby.name]: 1,
                });

                const reloaded = await openStamps(
                    page,
                    true,
                );

                expect(reloaded).toEqual(earned);
            },
        );

        test(
            "awards a goal achievement stamp and renders the actual award",
            async ({ page, registeredAccount }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const initial = await openRecords(page);

                expect(initial.records).toEqual([]);

                const hobby = initial.hobbies[0];

                if (!hobby) {
                    throw new Error(
                        "Seed hobby not available",
                    );
                }

                const created = await createRecordThroughUi(
                    page,
                    hobby,
                    "ST846 achieved goal",
                    true,
                );

                const persisted = await openRecords(
                    page,
                    true,
                );

                expect(persisted.records).toHaveLength(1);

                expect(persisted.records[0]).toMatchObject({
                    id: created.id,
                    goalAchieved: true,
                });

                await expectRecordCard(page, created);

                const state = await openStamps(page);

                const matching = expectRecordStamps(
                    state,
                    created,
                );

                expect(state.stamps).toHaveLength(
                    matching.length,
                );

                expect(state.summary).toEqual({
                    [hobby.name]: matching.length,
                });

                await expect(
                    page.getByRole("heading", {
                        name: "목표 달성",
                        exact: true,
                        level: 3,
                    }),
                ).toBeVisible();

                await expect(
                    page.getByText(
                        "설정한 취미 목표를 달성했어요!",
                        { exact: true },
                    ),
                ).toBeVisible();

                expect(
                    await openStamps(page, true),
                ).toEqual(state);
            },
        );

        test(
            "aggregates stamps across hobbies without leaking another user's records or awards",
            async ({
                page,
                browser,
                registeredAccount,
                accountFactory,
            }) => {
                const otherAccount =
                    await accountFactory();

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const initial = await openRecords(page);

                expect(initial.records).toEqual([]);

                const firstHobby = initial.hobbies[0];
                const secondHobby = initial.hobbies[1];

                if (!firstHobby || !secondHobby) {
                    throw new Error(
                        "Two seed hobbies are required",
                    );
                }

                expect(firstHobby.id).not.toBe(
                    secondHobby.id,
                );

                const first = await createRecordThroughUi(
                    page,
                    firstHobby,
                    "ST846 first hobby record",
                    false,
                );

                const second = await createRecordThroughUi(
                    page,
                    secondHobby,
                    "ST846 second hobby record",
                    false,
                );

                const third = await createRecordThroughUi(
                    page,
                    firstHobby,
                    "ST846 additional hobby record",
                    false,
                );

                const persisted = await openRecords(
                    page,
                    true,
                );

                expect(persisted.records).toHaveLength(3);

                expect(
                    persisted.records.map(
                        record => record.id,
                    ).sort((a, b) => a - b),
                ).toEqual(
                    [first.id, second.id, third.id]
                        .sort((a, b) => a - b),
                );

                for (const record of [
                    first,
                    second,
                    third,
                ]) {
                    await expectRecordCard(
                        page,
                        record,
                    );
                }

                const ownerStamps = await openStamps(
                    page,
                );

                expect(ownerStamps.stamps).toHaveLength(3);

                expectRecordStamps(ownerStamps, first);
                expectRecordStamps(ownerStamps, second);
                expectRecordStamps(ownerStamps, third);

                expect(ownerStamps.summary).toEqual({
                    [firstHobby.name]: 2,
                    [secondHobby.name]: 1,
                });

                const otherContext =
                    await browser.newContext({
                        baseURL: FRONTEND_URL,
                        serviceWorkers: "block",
                    });

                try {
                    await installLocalNetworkGuard(
                        otherContext,
                    );

                    const otherPage =
                        await otherContext.newPage();

                    await loginThroughUi(
                        otherPage,
                        otherAccount,
                    );

                    const otherRecords =
                        await openRecords(otherPage);

                    expect(otherRecords.records).toEqual([]);

                    const otherInitialStamps =
                        await openStamps(otherPage);

                    expect(
                        otherInitialStamps.stamps,
                    ).toEqual([]);

                    expect(
                        otherInitialStamps.summary,
                    ).toEqual({});

                    await openRecords(otherPage);

                    const otherRecord =
                        await createRecordThroughUi(
                            otherPage,
                            firstHobby,
                            "ST846 isolated user record",
                            false,
                        );

                    const otherStamps =
                        await openStamps(otherPage);

                    expect(
                        otherStamps.stamps,
                    ).toHaveLength(1);

                    expectRecordStamps(
                        otherStamps,
                        otherRecord,
                    );

                    expect(
                        otherStamps.summary,
                    ).toEqual({
                        [firstHobby.name]: 1,
                    });

                    expect(
                        ownerStamps.stamps.some(
                            stamp =>
                                stamp.id ===
                                otherStamps.stamps[0]?.id,
                        ),
                    ).toBe(false);

                    expect(
                        await openStamps(page, true),
                    ).toEqual(ownerStamps);

                    const ownerRecords =
                        await openRecords(page);

                    expect(
                        ownerRecords.records,
                    ).toHaveLength(3);

                    expect(
                        ownerRecords.records.some(
                            record =>
                                record.id === otherRecord.id,
                        ),
                    ).toBe(false);

                    await expect(
                        page.getByRole("heading", {
                            name: otherRecord.title,
                            exact: true,
                        }),
                    ).toHaveCount(0);
                } finally {
                    await otherContext.close();
                }
            },
        );
    },
);