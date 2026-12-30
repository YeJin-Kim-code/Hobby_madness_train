import { randomUUID } from "node:crypto";

import type {
    APIRequestContext,
    Locator,
    Page,
    Route,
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

interface CreatedEntity {
    id: EntityId;
    title?: string;
    content: string;
}

interface StampView {
    id: EntityId;
    stampType: string;
    record: {
        id: EntityId;
    };
}

interface CapturedMutation {
    key: string;
    payload: unknown;
}

interface CommittedMutation {
    status: number;
    body: unknown;
    entity: CreatedEntity;
}

const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const NETWORK_ERROR =
    "네트워크 연결이 끊겼습니다. 기존 입력값으로 다시 시도해 주세요.";

function deferred<T>() {
    let resolve!: (
        value: T | PromiseLike<T>,
    ) => void;

    let reject!: (
        reason?: unknown,
    ) => void;

    const promise = new Promise<T>(
        (res, rej) => {
            resolve = res;
            reject = rej;
        },
    );

    return {
        promise,
        resolve,
        reject,
    };
}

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
    };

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

async function readList<T>(
    api: APIRequestContext,
    token: string,
    pathname: string,
): Promise<T[]> {
    const response = await api.get(
        `${BACKEND_URL}${pathname}`,
        {
            headers: authorization(token),
        },
    );

    return readData<T[]>(response);
}

async function verifySingleEntity(
    api: APIRequestContext,
    token: string,
    pathname: string,
    expected: CreatedEntity,
): Promise<void> {
    const rows = await readList<CreatedEntity>(
        api,
        token,
        pathname,
    );

    expect(rows).toHaveLength(1);

    const actual = rows[0];

    expect(actual).toBeDefined();

    expect(String(actual?.id))
        .toBe(String(expected.id));

    expect(actual?.content)
        .toBe(expected.content);

    if (expected.title !== undefined) {
        expect(actual?.title)
            .toBe(expected.title);
    }
}

async function verifyRecordStamp(
    api: APIRequestContext,
    token: string,
    record: CreatedEntity,
): Promise<void> {
    const stamps = await readList<StampView>(
        api,
        token,
        "/api/stamps",
    );

    expect(stamps).toHaveLength(1);

    const stamp = stamps[0];

    expect(stamp?.stampType)
        .toBe("RECORD_CREATED");

    expect(String(stamp?.record.id))
        .toBe(String(record.id));
}

async function installResponseLoss(
    page: Page,
    pathname: string,
) {
    const url = `${BACKEND_URL}${pathname}`;

    const firstCommitted =
        deferred<CommittedMutation>();

    const releaseFirst =
        deferred<void>();

    const captured: CapturedMutation[] = [];

    let responseLost = false;

    const handler = async (
        route: Route,
    ): Promise<void> => {
        const request = route.request();

        if (request.method() !== "POST") {
            await route.fallback();
            return;
        }

        const key =
            request.headers()["idempotency-key"];

        captured.push({
            key,
            payload: request.postDataJSON(),
        });

        if (captured.length > 1) {
            // Retries use the real backend transport.
            await route.continue();
            return;
        }

        let upstream:
            Awaited<ReturnType<Route["fetch"]>>
            | undefined;

        try {
            // The request reaches the real backend.
            // Wait until its transaction has completed.

            upstream = await route.fetch({
                maxRetries: 0,
                maxRedirects: 0,
            });

            const body = await upstream.json();

            const committed = {
                status: upstream.status(),
                body,
                entity: body.data as CreatedEntity,
            };

            firstCommitted.resolve(committed);

            // Hold the actual successful response.
            // This makes the duplicate-click overlap
            // deterministic.

            await releaseFirst.promise;

            // The database has committed, but the browser
            // receives a transport failure instead.

            await route.abort("failed");

            responseLost = true;
        } catch (error) {
            firstCommitted.reject(error);

            try {
                await route.abort("failed");
            } catch {
                // Route may already be closed.
            }
        } finally {
            await upstream?.dispose();
        }
    };

    await page.route(url, handler);

    return {
        captured,

        committed: firstCommitted.promise,

        release() {
            releaseFirst.resolve(undefined);
        },

        wasResponseLost() {
            return responseLost;
        },

        async dispose() {
            releaseFirst.resolve(undefined);

            await page.unroute(
                url,
                handler,
            );
        },
    };
}

async function doubleClickWhilePending(
    page: Page,
    button: Locator,
): Promise<void> {
    await expect(button).toBeEnabled();

    await button.scrollIntoViewIfNeeded();

    const box = await button.boundingBox();

    if (!box) {
        throw new Error(
            "Submit button position unavailable",
        );
    }

    await page.mouse.dblclick(
        box.x + box.width / 2,
        box.y + box.height / 2,
    );
}

async function retryAndVerify(
    page: Page,
    button: Locator,
    pathname: string,
    captured: CapturedMutation[],
    committed: CommittedMutation,
): Promise<void> {
    const pending = page.waitForResponse(
        response => matchesApiResponse(
            response,
            "POST",
            pathname,
        ),
    );

    await expect(button).toBeEnabled();
    await button.click();

    const response = await pending;

    expect(response.status())
        .toBe(committed.status);

    expect(await response.json())
        .toEqual(committed.body);

    expect(captured).toHaveLength(2);

    const first = captured[0];
    const retry = captured[1];

    expect(first?.key).toMatch(UUID_V4);

    expect(retry?.key).toBe(
        first?.key,
    );

    expect(retry?.payload).toEqual(
        first?.payload,
    );
}

async function expectCommitted(
    committed: CommittedMutation,
): Promise<void> {
    expect(committed.status).toBe(201);

    expect(committed.entity)
        .toBeDefined();

    expect(
        String(committed.entity.id),
    ).toMatch(/^[1-9]\d*$/);
}

async function waitForNetworkFailure(
    page: Page,
    pathname: string,
    release: () => void,
): Promise<void> {
    const pending = page.waitForEvent(
        "requestfailed",
        {
            predicate: request => (
                request.method() === "POST" &&
                request.url() ===
                    `${BACKEND_URL}${pathname}`
            ),
        },
    );

    release();

    const failed = await pending;

    expect(failed.failure())
        .not.toBeNull();
}

test.describe(
    "Actual mutation response loss and idempotent retry",
    () => {
        test(
            "prevents duplicate posts after double-click and committed response loss",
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

                expect(
                    await readList(
                        api,
                        session.accessToken,
                        "/api/posts",
                    ),
                ).toEqual([]);

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await page.goto("/posts/write");

                await page.getByLabel(
                    "취미",
                    { exact: true },
                ).selectOption(
                    String(hobby.id),
                );

                const title =
                    "ST851 response loss post";

                const content =
                    "Synthetic post committed before response loss.";

                await page.getByLabel(
                    "제목",
                    { exact: true },
                ).fill(title);

                await page.getByLabel(
                    "내용",
                    { exact: true },
                ).fill(content);

                const button =
                    page.locator(
                        'form button[type="submit"]',
                    );

                const control =
                    await installResponseLoss(
                        page,
                        "/api/posts",
                    );

                try {
                    await doubleClickWhilePending(
                        page,
                        button,
                    );

                    const committed =
                        await control.committed;

                    await expectCommitted(committed);

                    expect(control.captured)
                        .toHaveLength(1);

                    expect(
                        control.captured[0]?.payload,
                    ).toEqual({
                        hobbyId: Number(hobby.id),
                        title,
                        content,
                    });

                    await expect(button)
                        .toBeDisabled();

                    await verifySingleEntity(
                        api,
                        session.accessToken,
                        "/api/posts",
                        committed.entity,
                    );

                    // The actual DB row exists before
                    // the browser receives any success response.

                    await expect(page).toHaveURL(
                        /\/posts\/write$/,
                    );

                    await waitForNetworkFailure(
                        page,
                        "/api/posts",
                        control.release,
                    );

                    await expect(
                        page.getByText(
                            NETWORK_ERROR,
                            { exact: true },
                        ),
                    ).toBeVisible();

                    await expect(
                        page.getByLabel(
                            "제목",
                            { exact: true },
                        ),
                    ).toHaveValue(title);

                    await expect(
                        page.getByLabel(
                            "내용",
                            { exact: true },
                        ),
                    ).toHaveValue(content);

                    await expect(
                        page.getByLabel(
                            "취미",
                            { exact: true },
                        ),
                    ).toHaveValue(
                        String(hobby.id),
                    );

                    await retryAndVerify(
                        page,
                        button,
                        "/api/posts",
                        control.captured,
                        committed,
                    );

                    expect(
                        control.wasResponseLost(),
                    ).toBe(true);

                    await expect(page)
                        .toHaveURL(/\/posts$/);

                    await expect(
                        page.getByRole("heading", {
                            name: title,
                            exact: true,
                        }),
                    ).toHaveCount(1);

                    await expect(
                        page.getByRole("heading", {
                            name: title,
                            exact: true,
                        }),
                    ).toBeVisible();

                    await verifySingleEntity(
                        api,
                        session.accessToken,
                        "/api/posts",
                        committed.entity,
                    );

                    await page.reload();

                    await expect(
                        page.getByRole("heading", {
                            name: title,
                            exact: true,
                        }),
                    ).toHaveCount(1);

                    expect(control.captured)
                        .toHaveLength(2);
                } finally {
                    await control.dispose();
                }
            },
        );

        test(
            "prevents duplicate records and duplicate stamp side effects after response loss",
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

                expect(
                    await readList(
                        api,
                        session.accessToken,
                        "/api/hobby-records",
                    ),
                ).toEqual([]);

                expect(
                    await readList(
                        api,
                        session.accessToken,
                        "/api/stamps",
                    ),
                ).toEqual([]);

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await page.goto("/records");

                const form = page.locator("form");

                const title =
                    "ST851 response loss record";

                const content =
                    "Synthetic hobby record committed before response loss.";

                await form.getByLabel(
                    "취미",
                    { exact: true },
                ).selectOption(
                    String(hobby.id),
                );

                await form.getByLabel(
                    "제목",
                    { exact: true },
                ).fill(title);

                await form.getByLabel(
                    "기록",
                    { exact: true },
                ).fill(content);

                await form.getByRole(
                    "checkbox",
                ).setChecked(false);

                const date =
                    await form.getByLabel(
                        "활동 날짜",
                    ).inputValue();

                const button =
                    form.locator(
                        'button[type="submit"]',
                    );

                const pathname =
                    "/api/hobby-records";

                const control =
                    await installResponseLoss(
                        page,
                        pathname,
                    );

                try {
                    await doubleClickWhilePending(
                        page,
                        button,
                    );

                    const committed =
                        await control.committed;

                    await expectCommitted(committed);

                    expect(control.captured)
                        .toHaveLength(1);

                    expect(
                        control.captured[0]?.payload,
                    ).toEqual({
                        hobbyId: Number(hobby.id),
                        title,
                        content,
                        activityDate: date,
                        goalAchieved: false,
                    });

                    await expect(button)
                        .toBeDisabled();

                    await verifySingleEntity(
                        api,
                        session.accessToken,
                        pathname,
                        committed.entity,
                    );

                    await verifyRecordStamp(
                        api,
                        session.accessToken,
                        committed.entity,
                    );

                    const card =
                        page.getByRole("article")
                            .filter({
                                has: page.getByRole(
                                    "heading",
                                    {
                                        name: title,
                                        exact: true,
                                    },
                                ),
                            });

                    await expect(card).toHaveCount(0);

                    await waitForNetworkFailure(
                        page,
                        pathname,
                        control.release,
                    );

                    await expect(
                        page.getByText(
                            NETWORK_ERROR,
                            { exact: true },
                        ),
                    ).toBeVisible();

                    await expect(
                        form.getByLabel(
                            "제목",
                            { exact: true },
                        ),
                    ).toHaveValue(title);

                    await expect(
                        form.getByLabel(
                            "기록",
                            { exact: true },
                        ),
                    ).toHaveValue(content);

                    await expect(
                        form.getByLabel(
                            "활동 날짜",
                        ),
                    ).toHaveValue(date);

                    await retryAndVerify(
                        page,
                        button,
                        pathname,
                        control.captured,
                        committed,
                    );

                    expect(
                        control.wasResponseLost(),
                    ).toBe(true);

                    await expect(card).toHaveCount(1);

                    await expect(card).toBeVisible();

                    await expect(
                        form.getByLabel(
                            "제목",
                            { exact: true },
                        ),
                    ).toHaveValue("");

                    await expect(
                        form.getByLabel(
                            "기록",
                            { exact: true },
                        ),
                    ).toHaveValue("");

                    await expect(
                        page.getByText(
                            "총 1개",
                            { exact: true },
                        ),
                    ).toBeVisible();

                    await expect(
                        page.getByText(
                            NETWORK_ERROR,
                            { exact: true },
                        ),
                    ).toHaveCount(0);

                    await verifySingleEntity(
                        api,
                        session.accessToken,
                        pathname,
                        committed.entity,
                    );

                    await verifyRecordStamp(
                        api,
                        session.accessToken,
                        committed.entity,
                    );

                    await page.reload();

                    await expect(card).toHaveCount(1);

                    await page.goto("/stamps");

                    await expect(
                        page.getByRole("heading", {
                            name: "나의 스탬프",
                            exact: true,
                        }),
                    ).toBeVisible();

                    await expect(
                        page.getByText(
                            "획득 완료",
                            { exact: true },
                        ),
                    ).toHaveCount(1);

                    expect(control.captured)
                        .toHaveLength(2);
                } finally {
                    await control.dispose();
                }
            },
        );

        test(
            "prevents duplicate comments and preserves the comment count after response loss",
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

                const postResponse =
                    await api.post(
                        `${BACKEND_URL}/api/posts`,
                        {
                            headers: {
                                ...authorization(
                                    session.accessToken,
                                ),
                                "Idempotency-Key":
                                    randomUUID(),
                            },
                            data: {
                                hobbyId: Number(hobby.id),
                                title:
                                    "ST851 comment retry post",
                                content:
                                    "Synthetic comment retry source.",
                            },
                        },
                    );

                expect(postResponse.status())
                    .toBe(201);

                const post =
                    await readData<CreatedEntity>(
                        postResponse,
                    );

                const pathname =
                    `/api/posts/${post.id}/comments`;

                expect(
                    await readList(
                        api,
                        session.accessToken,
                        pathname,
                    ),
                ).toEqual([]);

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await page.goto(
                    `/posts/${post.id}/comments`,
                );

                await expect(
                    page.getByRole("heading", {
                        name: "댓글 0",
                        exact: true,
                    }),
                ).toBeVisible();

                const content =
                    "ST851 committed comment before response loss";

                const input =
                    page.getByLabel(
                        "댓글 작성",
                        { exact: true },
                    );

                await input.fill(content);

                const button =
                    page.getByRole("button", {
                        name: "댓글 등록",
                        exact: true,
                    });

                const control =
                    await installResponseLoss(
                        page,
                        pathname,
                    );

                try {
                    await doubleClickWhilePending(
                        page,
                        button,
                    );

                    const committed =
                        await control.committed;

                    await expectCommitted(committed);

                    expect(control.captured)
                        .toHaveLength(1);

                    expect(
                        control.captured[0]?.payload,
                    ).toEqual({
                        content,
                    });

                    await expect(button)
                        .toBeDisabled();

                    await verifySingleEntity(
                        api,
                        session.accessToken,
                        pathname,
                        committed.entity,
                    );

                    await expect(
                        page.locator("section article"),
                    ).toHaveCount(0);

                    // CommentPage reports mutation errors
                    // through a native browser alert.

                    const alertMessage =
                        deferred<string>();

                    page.once(
                        "dialog",
                        async dialog => {
                            const message =
                                dialog.message();

                            await dialog.dismiss();

                            alertMessage.resolve(
                                message,
                            );
                        },
                    );

                    await waitForNetworkFailure(
                        page,
                        pathname,
                        control.release,
                    );

                    expect(
                        await alertMessage.promise,
                    ).toBe(NETWORK_ERROR);

                    await expect(input)
                        .toHaveValue(content);

                    await expect(
                        page.getByRole("heading", {
                            name: "댓글 0",
                            exact: true,
                        }),
                    ).toBeVisible();

                    await retryAndVerify(
                        page,
                        button,
                        pathname,
                        control.captured,
                        committed,
                    );

                    expect(
                        control.wasResponseLost(),
                    ).toBe(true);

                    await expect(input)
                        .toHaveValue("");

                    await expect(
                        page.getByRole("heading", {
                            name: "댓글 1",
                            exact: true,
                        }),
                    ).toBeVisible();

                    const renderedComment =
                        page.locator("section article")
                            .filter({
                                has: page.locator("p").and(
                                    page.getByText(
                                        content,
                                        { exact: true },
                                    ),
                                ),
                            });

                    await expect(renderedComment)
                        .toHaveCount(1);

                    await expect(renderedComment)
                        .toBeVisible();

                    await verifySingleEntity(
                        api,
                        session.accessToken,
                        pathname,
                        committed.entity,
                    );

                    await page.reload();

                    await expect(
                        page.getByRole("heading", {
                            name: "댓글 1",
                            exact: true,
                        }),
                    ).toBeVisible();

                    await expect(renderedComment)
                        .toHaveCount(1);

                    await page.goto("/posts");

                    const card =
                        page.getByRole("article")
                            .filter({
                                has: page.getByRole(
                                    "heading",
                                    {
                                        name: post.title!,
                                        exact: true,
                                    },
                                ),
                            });

                    await expect(card)
                        .toHaveCount(1);

                    await expect(card)
                        .toContainText("댓글 1");

                    const posts =
                        await readList<{
                            id: EntityId;
                            commentCount: number;
                        }>(
                            api,
                            session.accessToken,
                            "/api/posts",
                        );

                    const current =
                        posts.find(
                            item =>
                                String(item.id) ===
                                String(post.id),
                        );

                    expect(current?.commentCount)
                        .toBe(1);

                    expect(control.captured)
                        .toHaveLength(2);
                } finally {
                    await control.dispose();
                }
            },
        );
    },
);