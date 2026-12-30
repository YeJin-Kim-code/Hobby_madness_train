import { randomUUID } from "node:crypto";

import type {
    APIRequestContext,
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
    commentCount: number;
}

interface CommentView {
    id: EntityId;
    content: string;
    user: {
        id: EntityId;
        nickname: string;
    };
    createdAt: string;
    updatedAt: string;
}

const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const POST_PATH = "/api/posts";

function commentsPath(
    postId: EntityId,
): string {
    return `/api/posts/${postId}/comments`;
}

function commentPath(
    commentId: EntityId,
): string {
    return `/api/comments/${commentId}`;
}

function detailPath(
    postId: EntityId,
): string {
    return `/posts/${postId}/comments`;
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

function expectKey(
    response: Response,
): string {
    const key =
        response.request()
            .headers()["idempotency-key"];

    expect(key).toMatch(UUID_V4);

    return key;
}

async function seedPost(
    api: APIRequestContext,
    accessToken: string,
    title: string,
): Promise<PostView> {
    const headers = {
        Authorization: `Bearer ${accessToken}`,
    };

    const hobbyResponse = await api.get(
        `${BACKEND_URL}/api/hobbies`,
        { headers },
    );

    const hobbies =
        await readData<Hobby[]>(
            hobbyResponse,
        );

    const hobby = hobbies[0];

    if (!hobby) {
        throw new Error(
            "Seed hobby not available",
        );
    }

    const hobbyId = Number(hobby.id);

    expect(
        Number.isSafeInteger(hobbyId),
    ).toBe(true);

    expect(hobbyId).toBeGreaterThan(0);

    const response = await api.post(
        `${BACKEND_URL}${POST_PATH}`,
        {
            headers: {
                ...headers,
                "Idempotency-Key": randomUUID(),
            },
            data: {
                hobbyId,
                title,
                content: `Synthetic E2E post - ${title}`,
            },
        },
    );

    expect(response.status()).toBe(201);

    const post = await readData<PostView>(
        response,
    );

    expect(String(post.id)).toMatch(
        /^[1-9][0-9]*$/,
    );

    expect(post.title).toBe(title);

    return post;
}

function commentRow(
    page: Page,
    content: string,
) {
    return page.locator("section article").filter({
        has: page.locator("p").and(
            page.getByText(content, {
                exact: true,
            }),
        ),
    });
}

async function expectCommentRow(
    page: Page,
    comment: CommentView,
): Promise<void> {
    const row = commentRow(
        page,
        comment.content,
    );

    await expect(row).toHaveCount(1);
    await expect(row).toBeVisible();

    await expect(row).toContainText(
        comment.user.nickname,
    );
}

async function expectCommentCount(
    page: Page,
    count: number,
): Promise<void> {
    await expect(
        page.getByRole("heading", {
            name: `댓글 ${count}`,
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.locator("section article"),
    ).toHaveCount(count);
}

async function openComments(
    page: Page,
    post: PostView,
    reload = false,
): Promise<CommentView[]> {
    const postPending = waitForApi(
        page,
        "GET",
        `${POST_PATH}/${post.id}`,
    );

    const commentsPending = waitForApi(
        page,
        "GET",
        commentsPath(post.id),
    );

    if (reload) {
        await page.reload();
    } else {
        await page.goto(
            detailPath(post.id),
        );
    }

    const persistedPost =
        await readData<PostView>(
            await postPending,
        );

    expect(String(persistedPost.id)).toBe(
        String(post.id),
    );

    const comments =
        await readData<CommentView[]>(
            await commentsPending,
        );

    await expect(
        page.getByRole("heading", {
            name: post.title,
            exact: true,
            level: 1,
        }),
    ).toBeVisible();

    await expectCommentCount(
        page,
        comments.length,
    );

    expect(
        new Set(
            comments.map(
                comment => String(comment.id),
            ),
        ).size,
    ).toBe(comments.length);

    return comments;
}

async function createCommentThroughUi(
    page: Page,
    post: PostView,
    content: string,
    previousCount: number,
): Promise<{
    comment: CommentView;
    key: string;
}> {
    const input = page.getByLabel(
        "댓글 작성",
        { exact: true },
    );

    await input.fill(content);

    const pending = waitForApi(
        page,
        "POST",
        commentsPath(post.id),
    );

    await page.getByRole("button", {
        name: "댓글 등록",
        exact: true,
    }).click();

    const response = await pending;

    expect(response.status()).toBe(201);

    expect(
        response.request().postDataJSON(),
    ).toEqual({
        content: content.trim(),
    });

    const key = expectKey(response);

    const comment =
        await readData<CommentView>(
            response,
        );

    expect(String(comment.id)).toMatch(
        /^[1-9][0-9]*$/,
    );

    expect(comment.content).toBe(
        content.trim(),
    );

    await expectCommentRow(
        page,
        comment,
    );

    await expectCommentCount(
        page,
        previousCount + 1,
    );

    await expect(input).toHaveValue("");

    return {
        comment,
        key,
    };
}

function findComment(
    comments: CommentView[],
    id: EntityId,
): CommentView {
    const comment = comments.find(
        item =>
            String(item.id) === String(id),
    );

    expect(comment).toBeDefined();

    if (!comment) {
        throw new Error(
            "Expected persisted comment",
        );
    }

    return comment;
}

async function expectPostListCount(
    page: Page,
    post: PostView,
    count: number,
): Promise<void> {
    const pending = waitForApi(
        page,
        "GET",
        POST_PATH,
    );

    await page.goto("/posts");

    const posts =
        await readData<PostView[]>(
            await pending,
        );

    const current = posts.find(
        item =>
            String(item.id) === String(post.id),
    );

    expect(current).toBeDefined();

    expect(current?.commentCount).toBe(count);

    const card = page.getByRole("article").filter({
        has: page.getByRole("heading", {
            name: post.title,
            exact: true,
        }),
    });

    await expect(card).toHaveCount(1);

    await expect(card).toContainText(
        `댓글 ${count}`,
    );
}

test.describe(
    "Actual browser comment CRUD",
    () => {
        test(
            "creates valid comments and persists their count after reload",
            async ({
                page,
                api,
                registeredAccount,
            }) => {
                const session = await loginAccount(
                    api,
                    registeredAccount,
                );

                const post = await seedPost(
                    api,
                    session.accessToken,
                    "ST848 comment creation post",
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                expect(
                    await openComments(page, post),
                ).toEqual([]);

                await expect(
                    page.getByText(
                        "아직 댓글이 없습니다.",
                        { exact: true },
                    ),
                ).toBeVisible();

                const input = page.getByLabel(
                    "댓글 작성",
                    { exact: true },
                );

                const submit =
                    page.getByRole("button", {
                        name: "댓글 등록",
                        exact: true,
                    });

                await expect(submit).toBeDisabled();

                await input.fill("   ");

                await expect(submit).toBeDisabled();

                await expect(input).toHaveAttribute(
                    "maxlength",
                    "300",
                );

                const normal =
                    await createCommentThroughUi(
                        page,
                        post,
                        "  ST848 first comment  ",
                        0,
                    );

                expect(normal.comment.content).toBe(
                    "ST848 first comment",
                );

                await input.pressSequentially(
                    "a".repeat(301),
                );

                await expect(input).toHaveValue(
                    "a".repeat(300),
                );

                const boundary =
                    await createCommentThroughUi(
                        page,
                        post,
                        "a".repeat(300),
                        1,
                    );

                expect(
                    boundary.comment.content,
                ).toHaveLength(300);

                expect(boundary.key).not.toBe(
                    normal.key,
                );

                const persisted =
                    await openComments(
                        page,
                        post,
                        true,
                    );

                expect(persisted).toHaveLength(2);

                expect(
                    findComment(
                        persisted,
                        normal.comment.id,
                    ).content,
                ).toBe(normal.comment.content);

                expect(
                    findComment(
                        persisted,
                        boundary.comment.id,
                    ).content,
                ).toBe(boundary.comment.content);

                await expectCommentRow(
                    page,
                    normal.comment,
                );

                await expectCommentRow(
                    page,
                    boundary.comment,
                );

                await expectPostListCount(
                    page,
                    post,
                    2,
                );
            },
        );

        test(
            "updates only owned comments and protects comments from another user",
            async ({
                page,
                browser,
                api,
                registeredAccount,
                accountFactory,
            }) => {
                const otherAccount =
                    await accountFactory();

                const session = await loginAccount(
                    api,
                    registeredAccount,
                );

                const post = await seedPost(
                    api,
                    session.accessToken,
                    "ST848 comment ownership post",
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openComments(page, post);

                const owned =
                    await createCommentThroughUi(
                        page,
                        post,
                        "ST848 original owned comment",
                        0,
                    );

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

                    await openComments(
                        otherPage,
                        post,
                    );

                    const foreignRow = commentRow(
                        otherPage,
                        owned.comment.content,
                    );

                    await expect(
                        foreignRow.getByRole("button", {
                            name: "수정",
                            exact: true,
                        }),
                    ).toHaveCount(0);

                    await expect(
                        foreignRow.getByRole("button", {
                            name: "삭제",
                            exact: true,
                        }),
                    ).toHaveCount(0);

                    const other =
                        await createCommentThroughUi(
                            otherPage,
                            post,
                            "ST848 independent user comment",
                            1,
                        );

                    expect(
                        String(other.comment.user.id),
                    ).not.toBe(
                        String(owned.comment.user.id),
                    );

                    await openComments(
                        page,
                        post,
                        true,
                    );

                    const protectedOther =
                        commentRow(
                            page,
                            other.comment.content,
                        );

                    await expect(
                        protectedOther.getByRole(
                            "button",
                            {
                                name: "수정",
                                exact: true,
                            },
                        ),
                    ).toHaveCount(0);

                    await expect(
                        protectedOther.getByRole(
                            "button",
                            {
                                name: "삭제",
                                exact: true,
                            },
                        ),
                    ).toHaveCount(0);

                    const ownRow = commentRow(
                        page,
                        owned.comment.content,
                    );

                    await ownRow.getByRole(
                        "button",
                        {
                            name: "수정",
                            exact: true,
                        },
                    ).click();

                    const editor =
                        page.locator("section article")
                            .filter({
                                has: page.getByRole(
                                    "button",
                                    {
                                        name: "저장",
                                        exact: true,
                                    },
                                ),
                            });

                    const editInput =
                        editor.locator("textarea");

                    await expect(
                        editInput,
                    ).toHaveValue(
                        owned.comment.content,
                    );

                    await editInput.fill(
                        "Cancelled synthetic edit",
                    );

                    await editor.getByRole(
                        "button",
                        {
                            name: "취소",
                            exact: true,
                        },
                    ).click();

                    await expectCommentRow(
                        page,
                        owned.comment,
                    );

                    await expect(
                        page.locator("section article textarea"),
                    ).toHaveCount(0);

                    await ownRow.getByRole(
                        "button",
                        {
                            name: "수정",
                            exact: true,
                        },
                    ).click();

                    const saveButton =
                        editor.getByRole(
                            "button",
                            {
                                name: "저장",
                                exact: true,
                            },
                        );

                    await editInput.fill("  ");

                    await expect(
                        saveButton,
                    ).toBeDisabled();

                    const updatedContent =
                        "ST848 updated owned comment";

                    await editInput.fill(
                        `  ${updatedContent}  `,
                    );

                    const pending = waitForApi(
                        page,
                        "PATCH",
                        commentPath(
                            owned.comment.id,
                        ),
                    );

                    await saveButton.click();

                    const response = await pending;

                    expect(response.status()).toBe(200);

                    expect(
                        response.request().postDataJSON(),
                    ).toEqual({
                        content: updatedContent,
                    });

                    expect(
                        expectKey(response),
                    ).not.toBe(owned.key);

                    const updated =
                        await readData<CommentView>(
                            response,
                        );

                    expect(String(updated.id)).toBe(
                        String(owned.comment.id),
                    );

                    expect(
                        String(updated.user.id),
                    ).toBe(
                        String(owned.comment.user.id),
                    );

                    expect(updated.content).toBe(
                        updatedContent,
                    );

                    await expectCommentRow(
                        page,
                        updated,
                    );

                    await expectCommentRow(
                        page,
                        other.comment,
                    );

                    await expect(
                        commentRow(
                            page,
                            owned.comment.content,
                        ),
                    ).toHaveCount(0);

                    await expectCommentCount(
                        page,
                        2,
                    );

                    const persisted =
                        await openComments(
                            page,
                            post,
                            true,
                        );

                    expect(persisted).toHaveLength(2);

                    expect(
                        findComment(
                            persisted,
                            updated.id,
                        ).content,
                    ).toBe(updatedContent);

                    expect(
                        findComment(
                            persisted,
                            other.comment.id,
                        ).content,
                    ).toBe(other.comment.content);

                    // A post owner is not authorized
                    // to mutate another user's comment.

                    const unauthorizedUpdate =
                        await api.patch(
                            `${BACKEND_URL}${commentPath(other.comment.id)}`,
                            {
                                headers: {
                                    Authorization:
                                        `Bearer ${session.accessToken}`,
                                    "Idempotency-Key":
                                        randomUUID(),
                                },
                                data: {
                                    content:
                                        "Unauthorized modification",
                                },
                            },
                        );

                    expect(
                        [403, 404],
                    ).toContain(
                        unauthorizedUpdate.status(),
                    );

                    const unauthorizedDelete =
                        await api.delete(
                            `${BACKEND_URL}${commentPath(other.comment.id)}`,
                            {
                                headers: {
                                    Authorization:
                                        `Bearer ${session.accessToken}`,
                                    "Idempotency-Key":
                                        randomUUID(),
                                },
                            },
                        );

                    expect(
                        [403, 404],
                    ).toContain(
                        unauthorizedDelete.status(),
                    );

                    const protectedComments =
                        await openComments(
                            page,
                            post,
                            true,
                        );

                    expect(
                        protectedComments,
                    ).toHaveLength(2);

                    expect(
                        findComment(
                            protectedComments,
                            other.comment.id,
                        ).content,
                    ).toBe(other.comment.content);

                    expect(
                        findComment(
                            protectedComments,
                            updated.id,
                        ).content,
                    ).toBe(updatedContent);

                    const otherView =
                        await openComments(
                            otherPage,
                            post,
                            true,
                        );

                    expect(
                        findComment(
                            otherView,
                            updated.id,
                        ).content,
                    ).toBe(updatedContent);

                    await expectCommentRow(
                        otherPage,
                        other.comment,
                    );

                    await expectPostListCount(
                        page,
                        post,
                        2,
                    );
                } finally {
                    await otherContext.close();
                }
            },
        );

        test(
            "cancels deletion then removes one comment without affecting other comments or posts",
            async ({
                page,
                api,
                registeredAccount,
            }) => {
                const session = await loginAccount(
                    api,
                    registeredAccount,
                );

                const firstPost = await seedPost(
                    api,
                    session.accessToken,
                    "ST848 deletion target post",
                );

                const secondPost = await seedPost(
                    api,
                    session.accessToken,
                    "ST848 independent post",
                );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                await openComments(
                    page,
                    firstPost,
                );

                const removable =
                    await createCommentThroughUi(
                        page,
                        firstPost,
                        "ST848 removable comment",
                        0,
                    );

                const survivor =
                    await createCommentThroughUi(
                        page,
                        firstPost,
                        "ST848 preserved comment",
                        1,
                    );

                expect(
                    await openComments(
                        page,
                        secondPost,
                    ),
                ).toEqual([]);

                const independent =
                    await createCommentThroughUi(
                        page,
                        secondPost,
                        "ST848 independent post comment",
                        0,
                    );

                const firstComments =
                    await openComments(
                        page,
                        firstPost,
                    );

                expect(firstComments).toHaveLength(2);

                expect(
                    firstComments.some(
                        item =>
                            String(item.id) ===
                            String(independent.comment.id),
                    ),
                ).toBe(false);

                await expect(
                    commentRow(
                        page,
                        independent.comment.content,
                    ),
                ).toHaveCount(0);

                const targetRow = commentRow(
                    page,
                    removable.comment.content,
                );

                const deleteButton =
                    targetRow.getByRole(
                        "button",
                        {
                            name: "삭제",
                            exact: true,
                        },
                    );

                let deleteRequests = 0;

                const trackDelete = (
                    request: Request,
                ) => {
                    const url =
                        new URL(request.url());

                    if (
                        request.method() === "DELETE" &&
                        url.origin === BACKEND_URL &&
                        url.pathname ===
                            commentPath(
                                removable.comment.id,
                            )
                    ) {
                        deleteRequests += 1;
                    }
                };

                page.on("request", trackDelete);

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
                                "댓글을 삭제하시겠습니까?",
                            );

                            await dialog.dismiss();
                        },
                    );

                    await deleteButton.click();

                    expect(deleteRequests).toBe(0);

                    await expectCommentRow(
                        page,
                        removable.comment,
                    );

                    await expectCommentCount(
                        page,
                        2,
                    );

                    const afterCancel =
                        await openComments(
                            page,
                            firstPost,
                            true,
                        );

                    expect(afterCancel).toHaveLength(2);

                    findComment(
                        afterCancel,
                        removable.comment.id,
                    );

                    const pending = waitForApi(
                        page,
                        "DELETE",
                        commentPath(
                            removable.comment.id,
                        ),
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
                                "댓글을 삭제하시겠습니까?",
                            );

                            await dialog.accept();
                        },
                    );

                    await deleteButton.click();

                    const response = await pending;

                    expect(
                        [200, 204],
                    ).toContain(
                        response.status(),
                    );

                    expect(
                        expectKey(response),
                    ).not.toBe(removable.key);

                    await expect(
                        targetRow,
                    ).toHaveCount(0);

                    await expectCommentRow(
                        page,
                        survivor.comment,
                    );

                    await expectCommentCount(
                        page,
                        1,
                    );

                    expect(deleteRequests).toBe(1);

                    const remaining =
                        await openComments(
                            page,
                            firstPost,
                            true,
                        );

                    expect(remaining).toHaveLength(1);

                    expect(
                        findComment(
                            remaining,
                            survivor.comment.id,
                        ).content,
                    ).toBe(survivor.comment.content);

                    expect(
                        remaining.some(
                            item =>
                                String(item.id) ===
                                String(removable.comment.id),
                        ),
                    ).toBe(false);

                    const secondComments =
                        await openComments(
                            page,
                            secondPost,
                        );

                    expect(
                        secondComments,
                    ).toHaveLength(1);

                    expect(
                        findComment(
                            secondComments,
                            independent.comment.id,
                        ).content,
                    ).toBe(
                        independent.comment.content,
                    );

                    await expectCommentRow(
                        page,
                        independent.comment,
                    );

                    await expect(
                        commentRow(
                            page,
                            survivor.comment.content,
                        ),
                    ).toHaveCount(0);

                    await expectPostListCount(
                        page,
                        firstPost,
                        1,
                    );

                    await expectPostListCount(
                        page,
                        secondPost,
                        1,
                    );

                    expect(deleteRequests).toBe(1);
                } finally {
                    page.off(
                        "request",
                        trackDelete,
                    );
                }
            },
        );
    },
);