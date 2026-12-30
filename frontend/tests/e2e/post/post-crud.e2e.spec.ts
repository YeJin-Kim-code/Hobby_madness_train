import { randomUUID } from "node:crypto";

import type {
    Page,
    Response,
    Request,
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

type EntityId = number | string;

interface Hobby {
    id: EntityId;
    name: string;
}

interface PostView {
    id: EntityId;
    title: string;
    content: string;
    hobby: Hobby;
    user: {
        id: EntityId;
        nickname: string;
    };
    commentCount: number;
}

interface PostInput {
    hobbyId: number;
    title: string;
    content: string;
}

const POST_PATH = "/api/posts";
const HOBBY_PATH = "/api/hobbies";

const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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

async function readData<T>(
    response: Response,
): Promise<T> {
    expect(response.ok()).toBe(true);

    const body = await response.json();

    expect(body.data).toBeDefined();

    return body.data as T;
}

function expectIdempotencyKey(
    response: Response,
): string {
    const key =
        response.request().headers()["idempotency-key"];

    expect(key).toMatch(UUID_V4);

    return key;
}

function postPath(id: EntityId): string {
    return `${POST_PATH}/${id}`;
}

function detailPath(id: EntityId): string {
    return `/posts/${id}/comments`;
}

function findPost(
    posts: PostView[],
    id: EntityId,
): PostView {
    const post = posts.find(
        item => String(item.id) === String(id),
    );

    expect(post).toBeDefined();

    if (!post) {
        throw new Error("Expected persisted post");
    }

    return post;
}

function expectPostData(
    post: PostView,
    input: PostInput,
): void {
    expect(post.title).toBe(input.title);
    expect(post.content).toBe(input.content);

    expect(String(post.hobby.id)).toBe(
        String(input.hobbyId),
    );
}

async function openPosts(
    page: Page,
    reload = false,
): Promise<PostView[]> {
    const pending = waitForApi(
        page,
        "GET",
        POST_PATH,
    );

    if (reload) {
        await page.reload();
    } else {
        await page.goto("/posts");
    }

    const posts = await readData<PostView[]>(
        await pending,
    );

    await expect(
        page.getByRole("heading", {
            name: "취미 커뮤니티",
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByText(
            "게시글을 불러오는 중입니다...",
            { exact: true },
        ),
    ).toHaveCount(0);

    return posts;
}

async function expectPostCard(
    page: Page,
    post: PostView,
): Promise<void> {
    const card = page.getByRole("article").filter({
        has: page.getByRole("heading", {
            name: post.title,
            exact: true,
        }),
    });

    await expect(card).toHaveCount(1);
    await expect(card).toBeVisible();
    await expect(card).toContainText(post.content);
    await expect(card).toContainText(post.hobby.name);
    await expect(card).toContainText(post.user.nickname);
}

async function expectPostDetail(
    page: Page,
    post: PostView,
): Promise<void> {
    const article = page.getByRole("article").filter({
        has: page.getByRole("heading", {
            name: post.title,
            exact: true,
            level: 1,
        }),
    });

    await expect(article).toHaveCount(1);
    await expect(article).toBeVisible();
    await expect(article).toContainText(post.content);
    await expect(article).toContainText(post.hobby.name);
    await expect(article).toContainText(post.user.nickname);
}

async function openPostDetail(
    page: Page,
    id: EntityId,
): Promise<PostView> {
    const pending = waitForApi(
        page,
        "GET",
        postPath(id),
    );

    await page.goto(detailPath(id));

    const post = await readData<PostView>(
        await pending,
    );

    expect(String(post.id)).toBe(String(id));

    await expectPostDetail(page, post);

    return post;
}

async function fillPostForm(
    page: Page,
    hobbyId: EntityId,
    title: string,
    content: string,
): Promise<PostInput> {
    const numericHobbyId = Number(hobbyId);

    expect(
        Number.isSafeInteger(numericHobbyId),
    ).toBe(true);

    expect(numericHobbyId).toBeGreaterThan(0);

    await page.getByLabel(
        "취미",
        { exact: true },
    ).selectOption(String(hobbyId));

    await page.getByLabel(
        "제목",
        { exact: true },
    ).fill(title);

    await page.getByLabel(
        "내용",
        { exact: true },
    ).fill(content);

    return {
        hobbyId: numericHobbyId,
        title: title.trim(),
        content: content.trim(),
    };
}

async function createPostThroughUi(
    page: Page,
    title: string,
    content: string,
): Promise<{
    post: PostView;
    key: string;
    hobbies: Hobby[];
}> {
    await openPosts(page);

    const hobbiesPending = waitForApi(
        page,
        "GET",
        HOBBY_PATH,
    );

    await page.getByRole("link", {
        name: "글쓰기",
        exact: true,
    }).click();

    await expect(page).toHaveURL(/\/posts\/write$/);

    const hobbies = await readData<Hobby[]>(
        await hobbiesPending,
    );

    const hobby = hobbies[0];

    if (!hobby) {
        throw new Error("Seed hobby not available");
    }

    const input = await fillPostForm(
        page,
        hobby.id,
        title,
        content,
    );

    const createPending = waitForApi(
        page,
        "POST",
        POST_PATH,
    );

    const listPending = waitForApi(
        page,
        "GET",
        POST_PATH,
    );

    await page.getByRole("button", {
        name: "작성 완료",
        exact: true,
    }).click();

    const response = await createPending;

    expect(response.status()).toBe(201);

    expect(
        response.request().postDataJSON(),
    ).toEqual(input);

    const key = expectIdempotencyKey(response);

    const created = await readData<{
        id: EntityId;
        title: string;
        content: string;
    }>(response);

    expect(String(created.id)).toMatch(
        /^[1-9][0-9]*$/,
    );

    expect(created.title).toBe(input.title);
    expect(created.content).toBe(input.content);

    await expect(page).toHaveURL(/\/posts$/);

    const posts = await readData<PostView[]>(
        await listPending,
    );

    const post = findPost(posts, created.id);

    expectPostData(post, input);
    expect(post.commentCount).toBe(0);

    expect(
        posts.filter(
            item => String(item.id) === String(created.id),
        ),
    ).toHaveLength(1);

    await expectPostCard(page, post);

    return {
        post,
        key,
        hobbies,
    };
}

test.describe(
    "Actual browser post CRUD",
    () => {
        test(
            "creates a post through the actual form and persists it across reloads",
            async ({ page, registeredAccount }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                expect(
                    await openPosts(page),
                ).toEqual([]);

                await expect(
                    page.getByText(
                        "아직 게시글이 없습니다.",
                        { exact: true },
                    ),
                ).toBeVisible();

                const created =
                    await createPostThroughUi(
                        page,
                        "  ST847 first community post  ",
                        "  Synthetic community activity.  ",
                    );

                expect(created.post.title).toBe(
                    "ST847 first community post",
                );

                expect(created.post.content).toBe(
                    "Synthetic community activity.",
                );

                const persisted = await openPosts(
                    page,
                    true,
                );

                expect(persisted).toHaveLength(1);

                const post = findPost(
                    persisted,
                    created.post.id,
                );

                expect(post).toMatchObject({
                    title: created.post.title,
                    content: created.post.content,
                    hobby: created.post.hobby,
                });

                await expectPostCard(page, post);

                const detailPending = waitForApi(
                    page,
                    "GET",
                    postPath(post.id),
                );

                await page.getByRole("heading", {
                    name: post.title,
                    exact: true,
                }).click();

                await expect(page).toHaveURL(
                    new RegExp(
                        `${detailPath(post.id)}$`,
                    ),
                );

                const detail = await readData<PostView>(
                    await detailPending,
                );

                expect(String(detail.id)).toBe(
                    String(post.id),
                );

                expect(detail.title).toBe(post.title);
                expect(detail.content).toBe(post.content);

                await expectPostDetail(page, detail);

                const ownerArticle =
                    page.getByRole("article").filter({
                        has: page.getByRole("heading", {
                            name: post.title,
                            exact: true,
                            level: 1,
                        }),
                    });

                await expect(
                    ownerArticle.getByRole("link", {
                        name: "수정",
                        exact: true,
                    }),
                ).toBeVisible();

                await expect(
                    ownerArticle.getByRole("button", {
                        name: "삭제",
                        exact: true,
                    }),
                ).toBeVisible();
            },
        );

        test(
            "updates an owned post and rejects unauthorized mutations from another user",
            async ({
                page,
                browser,
                registeredAccount,
                accountFactory,
                api,
            }) => {
                const otherAccount =
                    await accountFactory();

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const created =
                    await createPostThroughUi(
                        page,
                        "ST847 original post",
                        "Original synthetic content",
                    );

                const post = await openPostDetail(
                    page,
                    created.post.id,
                );

                const editResponse = waitForApi(
                    page,
                    "GET",
                    postPath(post.id),
                );

                await page.getByRole("link", {
                    name: "수정",
                    exact: true,
                }).click();

                expect(
                    (await editResponse).ok(),
                ).toBe(true);

                await expect(page).toHaveURL(
                    new RegExp(
                        `/posts/${post.id}/edit$`,
                    ),
                );

                await expect(
                    page.getByRole("heading", {
                        name: "게시글 수정",
                        exact: true,
                    }),
                ).toBeVisible();

                await expect(
                    page.getByLabel("제목", {
                        exact: true,
                    }),
                ).toHaveValue(post.title);

                await expect(
                    page.getByLabel("내용", {
                        exact: true,
                    }),
                ).toHaveValue(post.content);

                await expect(
                    page.getByLabel("취미", {
                        exact: true,
                    }),
                ).toHaveValue(String(post.hobby.id));

                const anotherHobby =
                    created.hobbies.find(
                        hobby =>
                            String(hobby.id) !==
                            String(post.hobby.id),
                    );

                if (!anotherHobby) {
                    throw new Error(
                        "Second seed hobby not available",
                    );
                }

                const input = await fillPostForm(
                    page,
                    anotherHobby.id,
                    "  ST847 updated post  ",
                    "  Updated synthetic content  ",
                );

                const updatePending = waitForApi(
                    page,
                    "PUT",
                    postPath(post.id),
                );

                const detailPending = waitForApi(
                    page,
                    "GET",
                    postPath(post.id),
                );

                await page.getByRole("button", {
                    name: "수정 완료",
                    exact: true,
                }).click();

                const updatedResponse =
                    await updatePending;

                expect(
                    updatedResponse.ok(),
                ).toBe(true);

                expect(
                    updatedResponse.request().postDataJSON(),
                ).toEqual(input);

                const updateKey =
                    expectIdempotencyKey(
                        updatedResponse,
                    );

                expect(updateKey).not.toBe(
                    created.key,
                );

                const updated =
                    await readData<PostView>(
                        await detailPending,
                    );

                expect(String(updated.id)).toBe(
                    String(post.id),
                );

                expectPostData(updated, input);

                expect(String(updated.user.id)).toBe(
                    String(post.user.id),
                );

                await expect(page).toHaveURL(
                    new RegExp(
                        `${detailPath(post.id)}$`,
                    ),
                );

                await expectPostDetail(page, updated);

                const reloaded =
                    await openPostDetail(
                        page,
                        updated.id,
                    );

                expectPostData(reloaded, input);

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

                    await openPostDetail(
                        otherPage,
                        updated.id,
                    );

                    await expect(
                        otherPage.getByRole("link", {
                            name: "수정",
                            exact: true,
                        }),
                    ).toHaveCount(0);

                    await expect(
                        otherPage.getByRole("button", {
                            name: "삭제",
                            exact: true,
                        }),
                    ).toHaveCount(0);

                    const session = await loginAccount(
                        api,
                        otherAccount,
                    );

                    const unauthorizedHeaders = {
                        Authorization:
                            `Bearer ${session.accessToken}`,
                        "Idempotency-Key": randomUUID(),
                    };

                    const forbiddenUpdate =
                        await api.put(
                            `${BACKEND_URL}${postPath(updated.id)}`,
                            {
                                headers: unauthorizedHeaders,
                                data: {
                                    hobbyId: input.hobbyId,
                                    title: "Unauthorized change",
                                    content: "Unauthorized content",
                                },
                            },
                        );

                    expect(
                        [403, 404],
                    ).toContain(
                        forbiddenUpdate.status(),
                    );

                    const forbiddenDelete =
                        await api.delete(
                            `${BACKEND_URL}${postPath(updated.id)}`,
                            {
                                headers: {
                                    ...unauthorizedHeaders,
                                    "Idempotency-Key": randomUUID(),
                                },
                            },
                        );

                    expect(
                        [403, 404],
                    ).toContain(
                        forbiddenDelete.status(),
                    );

                    const protectedPost =
                        await openPostDetail(
                            page,
                            updated.id,
                        );

                    expectPostData(
                        protectedPost,
                        input,
                    );

                    expect(
                        String(protectedPost.user.id),
                    ).toBe(
                        String(post.user.id),
                    );
                } finally {
                    await otherContext.close();
                }

                const posts = await openPosts(page);

                expect(posts).toHaveLength(1);

                const finalPost =
                    findPost(posts, updated.id);

                expectPostData(finalPost, input);

                await expectPostCard(page, finalPost);

                await expect(
                    page.getByRole("heading", {
                        name: post.title,
                        exact: true,
                    }),
                ).toHaveCount(0);
            },
        );

        test(
            "cancels deletion then removes only the selected post and rejects access to the deleted resource",
            async ({ page, registeredAccount }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const removable =
                    await createPostThroughUi(
                        page,
                        "ST847 removable post",
                        "Post selected for deletion",
                    );

                const survivor =
                    await createPostThroughUi(
                        page,
                        "ST847 preserved post",
                        "Independent post content",
                    );

                const initial = await openPosts(page);

                expect(initial).toHaveLength(2);

                const post = await openPostDetail(
                    page,
                    removable.post.id,
                );

                const article =
                    page.getByRole("article").filter({
                        has: page.getByRole("heading", {
                            name: post.title,
                            exact: true,
                            level: 1,
                        }),
                    });

                const deleteButton =
                    article.getByRole("button", {
                        name: "삭제",
                        exact: true,
                    });

                let deleteRequests = 0;

                const trackDeletion = (
                    request: Request,
                ) => {
                    const url = new URL(request.url());

                    if (
                        request.method() === "DELETE" &&
                        url.origin === BACKEND_URL &&
                        url.pathname === postPath(post.id)
                    ) {
                        deleteRequests += 1;
                    }
                };

                page.on(
                    "request",
                    trackDeletion,
                );

                try {
                    page.once(
                        "dialog",
                        async dialog => {
                            expect(dialog.type()).toBe(
                                "confirm",
                            );

                            expect(
                                dialog.message(),
                            ).toBe(
                                "게시글을 삭제하시겠습니까?",
                            );

                            await dialog.dismiss();
                        },
                    );

                    await deleteButton.click();

                    await expectPostDetail(
                        page,
                        post,
                    );

                    expect(deleteRequests).toBe(0);

                    const afterCancellation =
                        await openPostDetail(
                            page,
                            post.id,
                        );

                    expect(
                        afterCancellation.title,
                    ).toBe(post.title);

                    const deletePending = waitForApi(
                        page,
                        "DELETE",
                        postPath(post.id),
                    );

                    const listPending = waitForApi(
                        page,
                        "GET",
                        POST_PATH,
                    );

                    page.once(
                        "dialog",
                        async dialog => {
                            expect(dialog.type()).toBe(
                                "confirm",
                            );

                            expect(
                                dialog.message(),
                            ).toBe(
                                "게시글을 삭제하시겠습니까?",
                            );

                            await dialog.accept();
                        },
                    );

                    await deleteButton.click();

                    const deleted =
                        await deletePending;

                    expect(
                        [200, 204],
                    ).toContain(
                        deleted.status(),
                    );

                    const deleteKey =
                        expectIdempotencyKey(
                            deleted,
                        );

                    expect(deleteKey).not.toBe(
                        removable.key,
                    );

                    await expect(page).toHaveURL(
                        /\/posts$/,
                    );

                    const remaining =
                        await readData<PostView[]>(
                            await listPending,
                        );

                    expect(remaining).toHaveLength(1);

                    expect(deleteRequests).toBe(1);

                    expect(
                        remaining.some(
                            item =>
                                String(item.id) ===
                                String(post.id),
                        ),
                    ).toBe(false);

                    const preserved = findPost(
                        remaining,
                        survivor.post.id,
                    );

                    expect(preserved.title).toBe(
                        survivor.post.title,
                    );

                    expect(preserved.content).toBe(
                        survivor.post.content,
                    );

                    await expectPostCard(
                        page,
                        preserved,
                    );

                    await expect(
                        page.getByRole("heading", {
                            name: post.title,
                            exact: true,
                        }),
                    ).toHaveCount(0);

                    const reloaded = await openPosts(
                        page,
                        true,
                    );

                    expect(reloaded).toHaveLength(1);

                    expect(
                        findPost(
                            reloaded,
                            survivor.post.id,
                        ).content,
                    ).toBe(survivor.post.content);

                    const missingPending =
                        waitForApi(
                            page,
                            "GET",
                            postPath(post.id),
                        );

                    await page.goto(
                        detailPath(post.id),
                    );

                    const missing =
                        await missingPending;

                    expect(missing.status()).toBe(404);

                    await expect(
                        page.getByText(
                            "게시글을 불러오지 못했습니다.",
                            { exact: true },
                        ),
                    ).toBeVisible();

                    await expect(
                        page.getByRole("heading", {
                            name: post.title,
                            exact: true,
                        }),
                    ).toHaveCount(0);

                    await openPostDetail(
                        page,
                        survivor.post.id,
                    );
                } finally {
                    page.off(
                        "request",
                        trackDeletion,
                    );
                }
            },
        );
    },
);