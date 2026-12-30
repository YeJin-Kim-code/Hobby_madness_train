import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    fireEvent,
    screen,
    waitFor,
    within,
} from "@testing-library/react";

import { http } from "msw";

import RecordPage from "../../../src/pages/RecordPage";
import StampPage from "../../../src/pages/StampPage";

import RecordCard from "../../../src/components/record/RecordCard";
import RecordForm from "../../../src/components/record/RecordForm";

import type {
    HobbyRecord,
    CreateRecordRequest,
} from "../../../src/api/recordApi";

import {
    isValidIdempotencyKey,
} from "../../../src/utils/idempotencyKey";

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
    apiUrl,
    createHobby,
    createRecord,
    createRecordRequest,
    createStamp,
    createApiResponse,
} from "../../fixtures/api";

import {
    createAuthenticatedSession,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    mockJson,
    mockApiError,
    mockNetworkError,
} from "../../mocks/responses";

import {
    mockServer,
} from "../../mocks/server";

const RECORD_URL =
    apiUrl("/hobby-records");

const HOBBY_URL =
    apiUrl("/hobbies");

const STAMP_URL =
    apiUrl("/stamps");

const SUMMARY_URL =
    apiUrl("/stamps/summary");

const PRIVATE_ERROR =
    "synthetic internal database details";

const oldRecord = createRecord();

const hobbies = [
    createHobby(),
    createHobby({
        id: 202,
        name: "Hiking",
        isPinned: false,
    }),
];

const newRecord = createRecord({
    id: 302,
    title: "New hiking record",
    content: "Completed a mountain walk.",
    hobby: {
        id: 202,
        name: "Hiking",
    },
    activityDate: "2026-12-02",
});

const validPayload =
    createRecordRequest(newRecord);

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

function recordFields() {
    return {
        hobby: screen.getByLabelText(/^취미$/),
        title: screen.getByLabelText(/^제목$/),
        content: screen.getByLabelText(/^기록$/),
        date: screen.getByLabelText(/^활동 날짜$/),
        goal: screen.getByRole("checkbox"),
    };
}

function fillRecordForm(
    values: CreateRecordRequest = validPayload,
) {
    const fields = recordFields();

    fireEvent.change(fields.hobby, {
        target: {
            value: String(values.hobbyId),
        },
    });

    fireEvent.change(fields.title, {
        target: {
            value: values.title,
        },
    });

    fireEvent.change(fields.content, {
        target: {
            value: values.content,
        },
    });

    fireEvent.change(fields.date, {
        target: {
            value: values.activityDate,
        },
    });

    const checkbox =
        fields.goal as HTMLInputElement;

    if (
        checkbox.checked !==
        values.goalAchieved
    ) {
        fireEvent.click(fields.goal);
    }
}

function expectFormValues(
    payload: CreateRecordRequest,
) {
    const fields = recordFields();

    expect(fields.hobby).toHaveValue(
        String(payload.hobbyId),
    );

    expect(fields.title).toHaveValue(
        payload.title,
    );

    expect(fields.content).toHaveValue(
        payload.content,
    );

    expect(fields.date).toHaveValue(
        payload.activityDate,
    );

    if (payload.goalAchieved) {
        expect(fields.goal).toBeChecked();
    } else {
        expect(fields.goal).not.toBeChecked();
    }
}

function expectFormDisabled() {
    for (
        const field of Object.values(
            recordFields(),
        )
    ) {
        expect(field).toBeDisabled();
    }
}

function expectFormEnabled() {
    for (
        const field of Object.values(
            recordFields(),
        )
    ) {
        expect(field).toBeEnabled();
    }
}

function addRecordButton() {
    return screen.getByRole("button", {
        name: /^기록 추가$/,
    });
}

function renderRecordPage() {
    return renderWithProviders(
        <RecordPage />,
        {
            initialEntries: ["/records"],
            auth: createAuthenticatedSession(),
        },
    );
}

function renderStampPage() {
    return renderWithProviders(
        <StampPage />,
        {
            initialEntries: ["/stamps"],
            auth: createAuthenticatedSession(),
        },
    );
}

function registerRecordLists(
    records: HobbyRecord[] = [oldRecord],
) {
    let recordCalls = 0;
    let hobbyCalls = 0;

    mockServer.use(
        http.get(
            RECORD_URL,
            ({ request }) => {
                recordCalls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(records),
                );
            },
        ),

        http.get(
            HOBBY_URL,
            ({ request }) => {
                hobbyCalls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(hobbies),
                );
            },
        ),
    );

    return {
        getRecordCalls: () => recordCalls,
        getHobbyCalls: () => hobbyCalls,
    };
}

async function waitForExistingRecord() {
    await screen.findByRole("heading", {
        name: oldRecord.title,
    });

    expect(
        screen.getByRole("option", {
            name: "Hiking",
        }),
    ).toBeInTheDocument();
}

function expectRecordCount(count: number) {
    expect(
        screen.getByText(
            `총 ${count}개`,
        ),
    ).toBeInTheDocument();
}

function recordArticle(
    title: string,
): HTMLElement {
    const article = screen.getByRole(
        "heading",
        { name: title },
    ).closest("article");

    if (!article) {
        throw new Error(
            `Record card not found: ${title}`,
        );
    }

    return article;
}

describe("RecordCard component", () => {
    it.each([
        false,
        true,
    ])(
        "renders the record and goalAchieved=%s",
        goalAchieved => {
            renderWithProviders(
                <RecordCard
                    hobby="Reading"
                    title={oldRecord.title}
                    content={oldRecord.content}
                    activityDate={
                        oldRecord.activityDate
                    }
                    goalAchieved={
                        goalAchieved
                    }
                />,
            );

            const article =
                screen.getByRole("article");

            expect(
                within(article).getByText(
                    "Reading",
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByRole(
                    "heading",
                    {
                        name: oldRecord.title,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    oldRecord.content,
                ),
            ).toBeInTheDocument();

            const formattedDate =
                new Date(
                    `${oldRecord.activityDate}T00:00:00`,
                ).toLocaleDateString("ko-KR");

            expect(
                within(article).getByText(
                    formattedDate,
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    goalAchieved
                        ? "🎯 목표 달성"
                        : "🌱 취미 기록 완료",
                ),
            ).toBeInTheDocument();
        },
    );
});

describe("RecordForm validation", () => {
    const cases = [
        {
            name: "missing hobby",
            override: {
                hobbyId: 0,
            },
        },
        {
            name: "whitespace title",
            override: {
                title: "   ",
            },
        },
        {
            name: "whitespace content",
            override: {
                content: "   ",
            },
        },
        {
            name: "missing activity date",
            override: {
                activityDate: "",
            },
        },
    ];

    it.each(cases)(
        "blocks $name without invoking the mutation",
        async ({ override }) => {
            const alertSpy =
                vi.spyOn(
                    window,
                    "alert",
                ).mockImplementation(() => {});

            const onAddRecord =
                vi.fn(async () => {});

            try {
                const view =
                    renderWithProviders(
                        <RecordForm
                            hobbies={hobbies}
                            onAddRecord={
                                onAddRecord
                            }
                        />,
                    );

                const values = {
                    ...validPayload,
                    ...override,
                };

                fillRecordForm(values);

                if (values.hobbyId === 0) {
                    fireEvent.change(
                        recordFields().hobby,
                        {
                            target: {
                                value: "",
                            },
                        },
                    );
                }

                await view.user.click(
                    addRecordButton(),
                );

                expect(
                    alertSpy,
                ).toHaveBeenCalledExactlyOnceWith(
                    "모든 필수 항목을 입력해주세요.",
                );

                expect(
                    onAddRecord,
                ).not.toHaveBeenCalled();

                expect(
                    addRecordButton(),
                ).toBeEnabled();
            } finally {
                alertSpy.mockRestore();
            }
        },
    );

    it(
        "disables all fields while an external mutation is submitting",
        async () => {
            const onAddRecord =
                vi.fn(async () => {});

            const view =
                renderWithProviders(
                    <RecordForm
                        hobbies={hobbies}
                        mutationSubmitting={true}
                        onAddRecord={onAddRecord}
                    />,
                );

            expectFormDisabled();

            expect(
                addRecordButton(),
            ).toBeDisabled();

            await view.user.click(
                addRecordButton(),
            );

            expect(
                onAddRecord,
            ).not.toHaveBeenCalled();
        },
    );
});

describe("RecordPage list lifecycle", () => {
    it(
        "loads record and hobby lists concurrently before rendering entries",
        async () => {
            const gate = createGate();

            let recordCalls = 0;
            let hobbyCalls = 0;

            mockServer.use(
                http.get(
                    RECORD_URL,
                    async ({ request }) => {
                        recordCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse([
                                oldRecord,
                                {
                                    ...newRecord,
                                    goalAchieved:
                                        true,
                                },
                            ]),
                        );
                    },
                ),

                http.get(
                    HOBBY_URL,
                    async ({ request }) => {
                        hobbyCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                hobbies,
                            ),
                        );
                    },
                ),
            );

            try {
                renderRecordPage();

                await waitFor(() => {
                    expect(recordCalls).toBe(1);
                    expect(hobbyCalls).toBe(1);
                });

                expect(
                    screen.getByText(
                        "기록을 불러오는 중...",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryAllByRole(
                        "article",
                    ),
                ).toHaveLength(0);

                gate.release();

                await waitForExistingRecord();

                expect(
                    screen.getAllByRole(
                        "article",
                    ),
                ).toHaveLength(2);

                expectRecordCount(2);

                expect(
                    within(
                        recordArticle(
                            oldRecord.title,
                        ),
                    ).getByText(
                        "🌱 취미 기록 완료",
                    ),
                ).toBeInTheDocument();

                expect(
                    within(
                        recordArticle(
                            newRecord.title,
                        ),
                    ).getByText(
                        "🎯 목표 달성",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByText(
                        "기록을 불러오는 중...",
                    ),
                ).not.toBeInTheDocument();

                expect(recordCalls).toBe(1);
                expect(hobbyCalls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders the empty record list",
        async () => {
            const list =
                registerRecordLists([]);

            renderRecordPage();

            expect(
                await screen.findByText(
                    /아직 작성한 기록이\s*없습니다\./,
                ),
            ).toBeInTheDocument();

            expectRecordCount(0);

            expect(
                screen.queryAllByRole(
                    "article",
                ),
            ).toHaveLength(0);

            expect(
                screen.getByRole("option", {
                    name: "Reading",
                }),
            ).toBeInTheDocument();

            expect(
                list.getRecordCalls(),
            ).toBe(1);

            expect(
                list.getHobbyCalls(),
            ).toBe(1);
        },
    );

    it.each([
        "records",
        "hobbies",
    ] as const)(
        "handles a failed %s request safely",
        async failedService => {
            mockServer.use(
                http.get(
                    RECORD_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        if (
                            failedService ===
                            "records"
                        ) {
                            return mockApiError(
                                500,
                                "INTERNAL_SERVER_ERROR",
                                PRIVATE_ERROR,
                            );
                        }

                        return mockJson(
                            createApiResponse([
                                oldRecord,
                            ]),
                        );
                    },
                ),

                http.get(
                    HOBBY_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        if (
                            failedService ===
                            "hobbies"
                        ) {
                            return mockNetworkError();
                        }

                        return mockJson(
                            createApiResponse(
                                hobbies,
                            ),
                        );
                    },
                ),
            );

            renderRecordPage();

            expect(
                await screen.findByText(
                    "기록을 불러오지 못했습니다.",
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    "기록을 불러오는 중...",
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryAllByRole(
                    "article",
                ),
            ).toHaveLength(0);

            expectRecordCount(0);

            expectAuthenticated();
        },
    );
});

describe("RecordPage creation lifecycle", () => {
    it.each([
        false,
        true,
    ])(
        "creates one record with goalAchieved=%s and prevents duplicate submissions",
        async goalAchieved => {
            const list =
                registerRecordLists();

            const gate = createGate();

            const created = {
                ...newRecord,
                goalAchieved,
            };

            const payload =
                createRecordRequest(created);

            const bodies: unknown[] = [];

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.post(
                    RECORD_URL,
                    async ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        keys.push(
                            request.headers.get(
                                "Idempotency-Key",
                            ),
                        );

                        bodies.push(
                            await request.json(),
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                created,
                            ),
                            201,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderRecordPage();

                await waitForExistingRecord();

                fillRecordForm(payload);

                expectFormValues(payload);

                await view.user.click(
                    addRecordButton(),
                );

                await waitFor(() => {
                    expect(
                        bodies,
                    ).toHaveLength(1);
                });

                const pendingButton =
                    screen.getByRole(
                        "button",
                        {
                            name:
                                "기록 저장 중...",
                        },
                    );

                expect(
                    pendingButton,
                ).toBeDisabled();

                expectFormDisabled();

                expectFormValues(payload);

                expectRecordCount(1);

                expect(
                    screen.queryByRole(
                        "heading",
                        {
                            name: created.title,
                        },
                    ),
                ).not.toBeInTheDocument();

                await view.user.click(
                    pendingButton,
                );

                expect(bodies).toHaveLength(1);

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: created.title,
                        },
                    ),
                ).toBeInTheDocument();

                const articles =
                    screen.getAllByRole(
                        "article",
                    );

                expect(
                    articles,
                ).toHaveLength(2);

                expect(
                    articles[0],
                ).toHaveTextContent(
                    created.title,
                );

                expect(
                    articles[1],
                ).toHaveTextContent(
                    oldRecord.title,
                );

                expect(
                    within(
                        recordArticle(
                            created.title,
                        ),
                    ).getByText(
                        goalAchieved
                            ? "🎯 목표 달성"
                            : "🌱 취미 기록 완료",
                    ),
                ).toBeInTheDocument();

                expectRecordCount(2);

                await waitFor(() => {
                    expectFormEnabled();

                    expect(
                        recordFields().title,
                    ).toHaveValue("");

                    expect(
                        recordFields().content,
                    ).toHaveValue("");

                    expect(
                        recordFields().goal,
                    ).not.toBeChecked();
                });

                expect(
                    recordFields().hobby,
                ).toHaveValue(
                    String(payload.hobbyId),
                );

                expect(
                    recordFields().date,
                ).toHaveValue(
                    new Date()
                        .toISOString()
                        .split("T")[0],
                );

                expect(
                    bodies,
                ).toEqual([payload]);

                expect(keys).toHaveLength(1);

                expect(
                    isValidIdempotencyKey(
                        keys[0],
                    ),
                ).toBe(true);

                expect(
                    list.getRecordCalls(),
                ).toBe(1);

                expect(
                    list.getHobbyCalls(),
                ).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "preserves failed record inputs and recovers using the same idempotency key",
        async () => {
            const list =
                registerRecordLists();

            const gate = createGate();

            const payload = {
                ...validPayload,
                goalAchieved: true,
            };

            const created = {
                ...newRecord,
                goalAchieved: true,
            };

            const keys: Array<
                string | null
            > = [];

            const bodies: unknown[] = [];

            mockServer.use(
                http.post(
                    RECORD_URL,
                    async ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        keys.push(
                            request.headers.get(
                                "Idempotency-Key",
                            ),
                        );

                        bodies.push(
                            await request.json(),
                        );

                        if (
                            keys.length === 1
                        ) {
                            return mockApiError(
                                500,
                                "INTERNAL_SERVER_ERROR",
                                PRIVATE_ERROR,
                            );
                        }

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                created,
                            ),
                            201,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderRecordPage();

                await waitForExistingRecord();

                fillRecordForm(payload);

                await view.user.click(
                    addRecordButton(),
                );

                const errorPattern =
                    /서버 오류가 발생했습니다\./;

                expect(
                    await screen.findByText(
                        errorPattern,
                    ),
                ).toBeInTheDocument();

                expectFormValues(payload);

                expectFormEnabled();

                expectRecordCount(1);

                expect(
                    screen.queryByText(
                        PRIVATE_ERROR,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.queryByRole(
                        "heading",
                        {
                            name: created.title,
                        },
                    ),
                ).not.toBeInTheDocument();

                expect(keys).toHaveLength(1);

                await view.user.click(
                    addRecordButton(),
                );

                await waitFor(() => {
                    expect(keys).toHaveLength(2);
                    expect(bodies).toHaveLength(2);
                });

                expect(
                    screen.queryByText(
                        errorPattern,
                    ),
                ).not.toBeInTheDocument();

                expectFormDisabled();
                expectFormValues(payload);

                expect(
                    isValidIdempotencyKey(
                        keys[0],
                    ),
                ).toBe(true);

                expect(
                    keys[1],
                ).toBe(keys[0]);

                expect(
                    bodies,
                ).toEqual([
                    payload,
                    payload,
                ]);

                gate.release();

                await screen.findByRole(
                    "heading",
                    {
                        name: created.title,
                    },
                );

                expectRecordCount(2);

                expect(
                    screen.getAllByRole(
                        "heading",
                        {
                            name: created.title,
                        },
                    ),
                ).toHaveLength(1);

                await waitFor(() => {
                    expectFormEnabled();

                    expect(
                        recordFields().title,
                    ).toHaveValue("");

                    expect(
                        recordFields().content,
                    ).toHaveValue("");
                });

                expect(
                    list.getRecordCalls(),
                ).toBe(1);

                expect(
                    list.getHobbyCalls(),
                ).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );
});

describe("StampPage component lifecycle", () => {
    it(
        "renders earned stamps and hobby summaries after both requests complete",
        async () => {
            const gate = createGate();

            let listCalls = 0;
            let summaryCalls = 0;

            const stamps = [
                createStamp({
                    id: 401,
                    stampType:
                        "RECORD_CREATED",
                }),
                createStamp({
                    id: 402,
                    stampType:
                        "GOAL_ACHIEVED",
                    hobby: {
                        id: 202,
                        name: "Hiking",
                    },
                }),
                createStamp({
                    id: 403,
                    stampType:
                        "RECORD_CREATED",
                }),
            ];

            mockServer.use(
                http.get(
                    STAMP_URL,
                    async ({ request }) => {
                        listCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                stamps,
                            ),
                        );
                    },
                ),

                http.get(
                    SUMMARY_URL,
                    async ({ request }) => {
                        summaryCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse({
                                Reading: 2,
                                Hiking: 1,
                            }),
                        );
                    },
                ),
            );

            try {
                renderStampPage();

                await waitFor(() => {
                    expect(listCalls).toBe(1);
                    expect(summaryCalls).toBe(1);
                });

                expect(
                    screen.getByText(
                        "스탬프를 불러오는 중입니다...",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByRole(
                        "heading",
                        {
                            name: "나의 스탬프",
                        },
                    ),
                ).not.toBeInTheDocument();

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name: "나의 스탬프",
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getAllByText(
                        "획득 완료",
                    ),
                ).toHaveLength(3);

                expect(
                    screen.getAllByRole(
                        "heading",
                        {
                            name: "취미 기록",
                            level: 3,
                        },
                    ),
                ).toHaveLength(2);

                expect(
                    screen.getByRole(
                        "heading",
                        {
                            name: "목표 달성",
                            level: 3,
                        },
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getAllByText(
                        "새로운 취미 기록을 남겼어요.",
                    ),
                ).toHaveLength(2);

                expect(
                    screen.getByText(
                        "설정한 취미 목표를 달성했어요!",
                    ),
                ).toBeInTheDocument();

                const earnedLabel =
                    screen.getByText(
                        "획득한 스탬프",
                        {
                            selector: "p",
                        },
                    );

                expect(
                    earnedLabel.parentElement,
                ).toHaveTextContent(
                    /3\s*개/,
                );

                const hobbyLabel =
                    screen.getByText(
                        "활동한 취미",
                    );

                expect(
                    hobbyLabel.parentElement,
                ).toHaveTextContent(
                    /2\s*개/,
                );

                const readingSummary =
                    screen.getByText(
                        "Reading",
                        {
                            selector: "span",
                        },
                    );

                expect(
                    readingSummary.parentElement,
                ).toHaveTextContent(
                    /2\s*개/,
                );

                const hikingSummary =
                    screen.getByText(
                        "Hiking",
                        {
                            selector: "span",
                        },
                    );

                expect(
                    hikingSummary.parentElement,
                ).toHaveTextContent(
                    /1\s*개/,
                );

                const date =
                    new Date(
                        createStamp().createdAt,
                    ).toLocaleDateString(
                        "ko-KR",
                    );

                expect(
                    screen.getAllByText(
                        `획득일 ${date}`,
                    ),
                ).toHaveLength(3);

                expect(listCalls).toBe(1);
                expect(summaryCalls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders zero earned stamps and both empty states",
        async () => {
            mockServer.use(
                http.get(
                    STAMP_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse([]),
                        );
                    },
                ),

                http.get(
                    SUMMARY_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse({}),
                        );
                    },
                ),
            );

            renderStampPage();

            await screen.findByRole(
                "heading",
                {
                    name: "나의 스탬프",
                },
            );

            expect(
                screen.getAllByText(
                    /아직 획득한 스탬프가\s*없습니다\./,
                ),
            ).toHaveLength(2);

            expect(
                screen.queryAllByText(
                    "획득 완료",
                ),
            ).toHaveLength(0);

            expect(
                screen.getByText(
                    "획득한 스탬프",
                    {
                        selector: "p",
                    },
                ).parentElement,
            ).toHaveTextContent(
                /0\s*개/,
            );

            expect(
                screen.getByText(
                    "활동한 취미",
                ).parentElement,
            ).toHaveTextContent(
                /0\s*개/,
            );
        },
    );

    it.each([
        "list",
        "summary",
    ] as const)(
        "handles a failed stamp %s request safely",
        async failedService => {
            mockServer.use(
                http.get(
                    STAMP_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        if (
                            failedService ===
                            "list"
                        ) {
                            return mockApiError(
                                500,
                                "INTERNAL_SERVER_ERROR",
                                PRIVATE_ERROR,
                            );
                        }

                        return mockJson(
                            createApiResponse([
                                createStamp(),
                            ]),
                        );
                    },
                ),

                http.get(
                    SUMMARY_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        if (
                            failedService ===
                            "summary"
                        ) {
                            return mockNetworkError();
                        }

                        return mockJson(
                            createApiResponse({
                                Reading: 1,
                            }),
                        );
                    },
                ),
            );

            renderStampPage();

            expect(
                await screen.findByText(
                    "스탬프 정보를 불러오지 못했습니다.",
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    "스탬프를 불러오는 중입니다...",
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryAllByText(
                    "획득 완료",
                ),
            ).toHaveLength(0);

            expectAuthenticated();
        },
    );
});