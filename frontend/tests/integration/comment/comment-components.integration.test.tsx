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

import {
    Route,
    Routes,
    useLocation,
} from "react-router-dom";

import { http } from "msw";

import CommentPage from "../../../src/pages/CommentPage";

import type {
    Comment,
} from "../../../src/api/comment";

import type {
    Post,
} from "../../../src/api/post";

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
    createUser,
    createOtherUser,
    createAuthenticatedSession,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
    createPost,
    createComment,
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

const POST_ID = 501;

const POST_URL =
    apiUrl(`/posts/${POST_ID}`);

const COMMENT_URL =
    apiUrl(`/posts/${POST_ID}/comments`);

const PRIVATE_ERROR =
    "synthetic internal comment database details";

const currentUser = createUser();

const otherUser = createOtherUser();

const ownedPost = createPost({
    id: POST_ID,
    user: currentUser,
    title: "Comment test post",
    commentCount: 2,
});

const ownComment = createComment({
    id: 601,
    content: "My original comment",
    user: currentUser,
});

const otherComment = createComment({
    id: 602,
    content: "Another user's comment",
    user: otherUser,
});

const newComment = createComment({
    id: 603,
    content: "New synthetic comment",
    user: currentUser,
});

const initialComments = [
    ownComment,
    otherComment,
];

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

function CommentRoutes() {
    return (
        <>
            <LocationProbe />

            <Routes>
                <Route
                    path="/posts/:postId/comments"
                    element={<CommentPage />}
                />

                <Route
                    path="/posts"
                    element={
                        <h1>Test Post List</h1>
                    }
                />

                <Route
                    path="/posts/:postId/edit"
                    element={
                        <h1>Test Post Edit</h1>
                    }
                />
            </Routes>
        </>
    );
}

function renderCommentPage(
    postId: string = String(POST_ID),
) {
    return renderWithProviders(
        <CommentRoutes />,
        {
            auth:
                createAuthenticatedSession(
                    currentUser,
                ),
            initialEntries: [
                `/posts/${postId}/comments`,
            ],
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

function registerInitialData(
    post: Post = ownedPost,
    comments: Comment[] = initialComments,
) {
    let postCalls = 0;
    let commentCalls = 0;

    mockServer.use(
        http.get(
            POST_URL,
            ({ request }) => {
                postCalls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(post),
                );
            },
        ),

        http.get(
            COMMENT_URL,
            ({ request }) => {
                commentCalls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(comments),
                );
            },
        ),
    );

    return {
        getPostCalls: () => postCalls,
        getCommentCalls: () => commentCalls,
    };
}

async function waitForPost() {
    await screen.findByRole(
        "heading",
        {
            name: ownedPost.title,
            level: 1,
        },
    );
}

function postArticle(): HTMLElement {
    const article = screen.getByRole(
        "heading",
        {
            name: ownedPost.title,
            level: 1,
        },
    ).closest("article");

    if (!article) {
        throw new Error(
            "Post article not found",
        );
    }

    return article;
}

function commentArticle(
    content: string,
): HTMLElement {
    const article =
        screen.getByText(
            content,
        ).closest("article");

    if (!article) {
        throw new Error(
            "Comment article not found",
        );
    }

    return article;
}

function commentInput() {
    return screen.getByLabelText(
        /^댓글 작성$/,
    );
}

function registerButton() {
    return screen.getByRole(
        "button",
        {
            name: /^댓글 등록$/,
        },
    );
}

function enterComment(
    content: string,
) {
    fireEvent.change(commentInput(), {
        target: {
            value: content,
        },
    });
}

function expectCommentCount(
    count: number,
) {
    expect(
        screen.getByRole(
            "heading",
            {
                name: `댓글 ${count}`,
                level: 2,
            },
        ),
    ).toBeInTheDocument();

    expect(
        within(
            postArticle(),
        ).getByText(
            `💬 ${count}`,
        ),
    ).toBeInTheDocument();

    expect(
        screen.getAllByRole(
            "article",
        ),
    ).toHaveLength(
        count + 1,
    );
}

function expectOwnerControls() {
    const post = within(
        postArticle(),
    );

    expect(
        post.getByRole("link", {
            name: "수정",
        }),
    ).toHaveAttribute(
        "href",
        `/posts/${POST_ID}/edit`,
    );

    expect(
        post.getByRole("button", {
            name: "삭제",
        }),
    ).toBeEnabled();

    const mine = within(
        commentArticle(
            ownComment.content,
        ),
    );

    expect(
        mine.getByText("나"),
    ).toBeInTheDocument();

    expect(
        mine.getByRole("button", {
            name: "수정",
        }),
    ).toBeEnabled();

    expect(
        mine.getByRole("button", {
            name: "삭제",
        }),
    ).toBeEnabled();

    const other = within(
        commentArticle(
            otherComment.content,
        ),
    );

    expect(
        other.queryByText("나"),
    ).not.toBeInTheDocument();

    expect(
        other.queryByRole("button", {
            name: "수정",
        }),
    ).not.toBeInTheDocument();

    expect(
        other.queryByRole("button", {
            name: "삭제",
        }),
    ).not.toBeInTheDocument();
}

describe("CommentPage list lifecycle", () => {
    it(
        "loads post and comments concurrently and renders owner-specific actions",
        async () => {
            const gate = createGate();

            let postCalls = 0;
            let commentCalls = 0;

            mockServer.use(
                http.get(
                    POST_URL,
                    async ({ request }) => {
                        postCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                ownedPost,
                            ),
                        );
                    },
                ),

                http.get(
                    COMMENT_URL,
                    async ({ request }) => {
                        commentCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                initialComments,
                            ),
                        );
                    },
                ),
            );

            try {
                renderCommentPage();

                await waitFor(() => {
                    expect(postCalls).toBe(1);
                    expect(commentCalls).toBe(1);
                });

                expect(
                    screen.getByText(
                        "게시글을 불러오는 중입니다...",
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryAllByRole(
                        "article",
                    ),
                ).toHaveLength(0);

                gate.release();

                await waitForPost();

                expectCommentCount(2);

                expect(
                    within(
                        postArticle(),
                    ).getByText(
                        ownedPost.content,
                    ),
                ).toBeInTheDocument();

                expect(
                    within(
                        postArticle(),
                    ).getByText(
                        ownedPost.hobby.name,
                    ),
                ).toBeInTheDocument();

                for (
                    const item of
                    initialComments
                ) {
                    const article =
                        within(
                            commentArticle(
                                item.content,
                            ),
                        );

                    expect(
                        article.getByText(
                            item.user.nickname!,
                        ),
                    ).toBeInTheDocument();

                    expect(
                        article.getByText(
                            new Date(
                                item.createdAt,
                            ).toLocaleString(
                                "ko-KR",
                            ),
                        ),
                    ).toBeInTheDocument();
                }

                expectOwnerControls();

                expect(
                    screen.queryByText(
                        currentUser.email,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.queryByText(
                        otherUser.email,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.queryByText(
                        "게시글을 불러오는 중입니다...",
                    ),
                ).not.toBeInTheDocument();

                expect(postCalls).toBe(1);
                expect(commentCalls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders an empty comment list with zero count",
        async () => {
            const data =
                registerInitialData(
                    ownedPost,
                    [],
                );

            renderCommentPage();

            await waitForPost();

            expect(
                screen.getByText(
                    "아직 댓글이 없습니다.",
                ),
            ).toBeInTheDocument();

            expectCommentCount(0);

            expect(
                commentInput(),
            ).toBeEnabled();

            expect(
                registerButton(),
            ).toBeDisabled();

            expect(
                data.getPostCalls(),
            ).toBe(1);

            expect(
                data.getCommentCalls(),
            ).toBe(1);
        },
    );

    it.each([
        "post",
        "comments",
    ] as const)(
        "handles a failed %s request without showing partial data",
        async failedService => {
            mockServer.use(
                http.get(
                    POST_URL,
                    () => {
                        if (
                            failedService ===
                            "post"
                        ) {
                            return mockApiError(
                                500,
                                "INTERNAL_SERVER_ERROR",
                                PRIVATE_ERROR,
                            );
                        }

                        return mockJson(
                            createApiResponse(
                                ownedPost,
                            ),
                        );
                    },
                ),

                http.get(
                    COMMENT_URL,
                    () => {
                        if (
                            failedService ===
                            "comments"
                        ) {
                            return mockNetworkError();
                        }

                        return mockJson(
                            createApiResponse(
                                initialComments,
                            ),
                        );
                    },
                ),
            );

            renderCommentPage();

            expect(
                await screen.findByText(
                    "게시글을 불러오지 못했습니다.",
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryAllByRole(
                    "article",
                ),
            ).toHaveLength(0);

            expect(
                screen.queryByLabelText(
                    /^댓글 작성$/,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.getByRole(
                    "link",
                    {
                        name:
                            "커뮤니티로 돌아가기",
                    },
                ),
            ).toHaveAttribute(
                "href",
                "/posts",
            );

            expectAuthenticated();
        },
    );

    it(
        "rejects a nonnumeric post identifier before requesting data",
        async () => {
            let calls = 0;

            mockServer.use(
                http.get(
                    apiUrl("/posts/:id"),
                    () => {
                        calls += 1;

                        return mockJson(
                            createApiResponse(
                                ownedPost,
                            ),
                        );
                    },
                ),

                http.get(
                    apiUrl(
                        "/posts/:id/comments",
                    ),
                    () => {
                        calls += 1;

                        return mockJson(
                            createApiResponse(
                                initialComments,
                            ),
                        );
                    },
                ),
            );

            renderCommentPage("invalid");

            expect(
                await screen.findByText(
                    "잘못된 게시글입니다.",
                ),
            ).toBeInTheDocument();

            expect(calls).toBe(0);

            expect(
                screen.queryByLabelText(
                    /^댓글 작성$/,
                ),
            ).not.toBeInTheDocument();
        },
    );

    it(
        "hides post mutation controls for a different post owner",
        async () => {
            registerInitialData({
                ...ownedPost,
                user: otherUser,
            });

            renderCommentPage();

            await waitForPost();

            const post =
                within(postArticle());

            expect(
                post.queryByRole(
                    "link",
                    {
                        name: "수정",
                    },
                ),
            ).not.toBeInTheDocument();

            expect(
                post.queryByRole(
                    "button",
                    {
                        name: "삭제",
                    },
                ),
            ).not.toBeInTheDocument();

            expect(
                post.queryByText("나"),
            ).not.toBeInTheDocument();

            expect(
                within(
                    commentArticle(
                        ownComment.content,
                    ),
                ).getByRole(
                    "button",
                    {
                        name: "수정",
                    },
                ),
            ).toBeEnabled();

            expectAuthenticated();
        },
    );
});

describe("Comment input validation", () => {
    it.each([
        {
            name: "empty",
            content: "",
        },
        {
            name: "whitespace",
            content: "   ",
        },
    ])(
        "blocks $name comment submission",
        async ({ content }) => {
            registerInitialData();

            let calls = 0;

            mockServer.use(
                http.post(
                    COMMENT_URL,
                    () => {
                        calls += 1;

                        return mockJson(
                            createApiResponse(
                                newComment,
                            ),
                            201,
                        );
                    },
                ),
            );

            const view =
                renderCommentPage();

            await waitForPost();

            enterComment(content);

            expect(
                registerButton(),
            ).toBeDisabled();

            await view.user.click(
                registerButton(),
            );

            expect(calls).toBe(0);

            expectCommentCount(2);

            expect(
                screen.getByText(
                    `${content.length} / 300`,
                ),
            ).toBeInTheDocument();
        },
    );

    it(
        "accepts 300 characters and prevents additional user input",
        async () => {
            registerInitialData();

            const view =
                renderCommentPage();

            await waitForPost();

            expect(
                commentInput(),
            ).toHaveAttribute(
                "maxlength",
                "300",
            );

            enterComment(
                "a".repeat(299),
            );

            await view.user.type(
                commentInput(),
                "bc",
            );

            const value =
                (commentInput() as HTMLTextAreaElement).value;

            expect(
                value.length,
            ).toBe(300);

            expect(value).toBe(
                "a".repeat(299) + "b",
            );

            expect(
                screen.getByText(
                    "300 / 300",
                ),
            ).toBeInTheDocument();

            expect(
                registerButton(),
            ).toBeEnabled();

            expectCommentCount(2);
        },
    );
});

describe("Comment creation lifecycle", () => {
    it(
        "creates one trimmed comment and blocks repeated submission while pending",
        async () => {
            const data =
                registerInitialData();

            const gate = createGate();

            const bodies: unknown[] = [];

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.post(
                    COMMENT_URL,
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
                                newComment,
                            ),
                            201,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderCommentPage();

                await waitForPost();

                const raw =
                    `  ${newComment.content}  `;

                enterComment(raw);

                await view.user.click(
                    registerButton(),
                );

                await waitFor(() => {
                    expect(
                        bodies,
                    ).toHaveLength(1);
                });

                expect(
                    commentInput(),
                ).toBeDisabled();

                expect(
                    commentInput(),
                ).toHaveValue(raw);

                expect(
                    registerButton(),
                ).toBeDisabled();

                const actions = within(
                    commentArticle(
                        ownComment.content,
                    ),
                );

                expect(
                    actions.getByRole(
                        "button",
                        {
                            name: "수정",
                        },
                    ),
                ).toBeDisabled();

                expect(
                    actions.getByRole(
                        "button",
                        {
                            name: "삭제",
                        },
                    ),
                ).toBeDisabled();

                expect(
                    within(
                        postArticle(),
                    ).getByRole(
                        "button",
                        {
                            name: "삭제",
                        },
                    ),
                ).toBeDisabled();

                expectCommentCount(2);

                await view.user.click(
                    registerButton(),
                );

                expect(
                    bodies,
                ).toEqual([
                    {
                        content:
                            newComment.content,
                    },
                ]);

                expect(keys).toHaveLength(1);

                expect(
                    isValidIdempotencyKey(
                        keys[0],
                    ),
                ).toBe(true);

                gate.release();

                expect(
                    await screen.findByText(newComment.content, { selector: "article p" }),
                ).toBeInTheDocument();

                expectCommentCount(3);

                expect(
                    screen.getAllByText(newComment.content, { selector: "article p" }),
                ).toHaveLength(1);

                await waitFor(() => {
                    expect(
                        commentInput(),
                    ).toHaveValue("");

                    expect(
                        commentInput(),
                    ).toBeEnabled();
                });

                expect(
                    registerButton(),
                ).toBeDisabled();

                expect(
                    screen.getByText(
                        "0 / 300",
                    ),
                ).toBeInTheDocument();

                expect(
                    data.getPostCalls(),
                ).toBe(1);

                expect(
                    data.getCommentCalls(),
                ).toBe(1);

                expectOwnerControls();

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "retains failed comment input and reuses its key on retry",
        async () => {
            const data =
                registerInitialData();

            const gate = createGate();

            const alertSpy =
                vi.spyOn(
                    window,
                    "alert",
                ).mockImplementation(
                    () => {},
                );

            const bodies: unknown[] = [];

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.post(
                    COMMENT_URL,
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
                                newComment,
                            ),
                            201,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderCommentPage();

                await waitForPost();

                enterComment(
                    newComment.content,
                );

                await view.user.click(
                    registerButton(),
                );

                await waitFor(() => {
                    expect(
                        alertSpy,
                    ).toHaveBeenCalledTimes(1);

                    expect(
                        registerButton(),
                    ).toBeEnabled();
                });

                expect(
                    alertSpy,
                ).toHaveBeenCalledWith(
                    expect.stringContaining(
                        "서버 오류가 발생했습니다.",
                    ),
                );

                expect(
                    alertSpy.mock.calls[0]?.[0],
                ).not.toContain(
                    PRIVATE_ERROR,
                );

                expect(
                    commentInput(),
                ).toHaveValue(
                    newComment.content,
                );

                expectCommentCount(2);

                expect(
                    screen.queryByText(newComment.content, { selector: "article p" }),
                ).not.toBeInTheDocument();

                expect(
                    within(
                        commentArticle(
                            ownComment.content,
                        ),
                    ).getByRole(
                        "button",
                        {
                            name: "삭제",
                        },
                    ),
                ).toBeDisabled();

                expect(
                    within(
                        postArticle(),
                    ).getByRole(
                        "button",
                        {
                            name: "삭제",
                        },
                    ),
                ).toBeDisabled();

                expect(keys).toHaveLength(1);

                await view.user.click(
                    registerButton(),
                );

                await waitFor(() => {
                    expect(keys).toHaveLength(2);
                    expect(bodies).toHaveLength(2);
                });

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
                    {
                        content:
                            newComment.content,
                    },
                    {
                        content:
                            newComment.content,
                    },
                ]);

                gate.release();

                await screen.findByText(newComment.content, { selector: "article p" });

                expectCommentCount(3);

                expect(
                    screen.getAllByText(newComment.content, { selector: "article p" }),
                ).toHaveLength(1);

                await waitFor(() => {
                    expect(
                        commentInput(),
                    ).toHaveValue("");

                    expect(
                        commentInput(),
                    ).toBeEnabled();
                });

                expect(
                    alertSpy,
                ).toHaveBeenCalledTimes(1);

                expectOwnerControls();

                expect(
                    data.getPostCalls(),
                ).toBe(1);

                expect(
                    data.getCommentCalls(),
                ).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
                alertSpy.mockRestore();
            }
        },
    );

    it(
        "does not append a duplicate row when a response returns an existing comment ID",
        async () => {
            registerInitialData();

            const replayedComment = {
                ...ownComment,
                content:
                    "Replayed comment result",
            };

            let calls = 0;

            mockServer.use(
                http.post(
                    COMMENT_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse(
                                replayedComment,
                            ),
                            201,
                        );
                    },
                ),
            );

            const view =
                renderCommentPage();

            await waitForPost();

            enterComment(
                replayedComment.content,
            );

            await view.user.click(
                registerButton(),
            );

            expect(
                await screen.findByText(
                    replayedComment.content,
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    ownComment.content,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.getAllByText(
                    replayedComment.content,
                ),
            ).toHaveLength(1);

            expect(
                screen.getByText(
                    otherComment.content,
                ),
            ).toBeInTheDocument();

            expectCommentCount(2);

            expect(calls).toBe(1);
        },
    );
});

describe("Owned comment mutation controls", () => {
    it(
        "cancels an edit and then updates only the selected comment",
        async () => {
            const data =
                registerInitialData();

            const gate = createGate();

            const updated = {
                ...ownComment,
                content:
                    "Updated synthetic comment",
            };

            const bodies: unknown[] = [];

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.patch(
                    apiUrl(
                        `/comments/${ownComment.id}`,
                    ),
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
                                updated,
                            ),
                        );
                    },
                ),
            );

            try {
                const view =
                    renderCommentPage();

                await waitForPost();

                const originalArticle =
                    commentArticle(
                        ownComment.content,
                    );

                await view.user.click(
                    within(
                        originalArticle,
                    ).getByRole(
                        "button",
                        {
                            name: "수정",
                        },
                    ),
                );

                const editor =
                    within(
                        originalArticle,
                    ).getByRole("textbox");

                expect(editor).toHaveValue(
                    ownComment.content,
                );

                expect(
                    editor,
                ).toHaveAttribute(
                    "maxlength",
                    "300",
                );

                fireEvent.change(editor, {
                    target: {
                        value:
                            "Cancelled draft",
                    },
                });

                await view.user.click(
                    within(
                        originalArticle,
                    ).getByRole(
                        "button",
                        {
                            name: "취소",
                        },
                    ),
                );

                expect(
                    screen.getByText(
                        ownComment.content,
                    ),
                ).toBeInTheDocument();

                expect(bodies).toHaveLength(0);

                const secondArticle =
                    commentArticle(
                        ownComment.content,
                    );

                await view.user.click(
                    within(
                        secondArticle,
                    ).getByRole(
                        "button",
                        {
                            name: "수정",
                        },
                    ),
                );

                const secondEditor =
                    within(
                        secondArticle,
                    ).getByRole("textbox");

                fireEvent.change(
                    secondEditor,
                    {
                        target: {
                            value:
                                `  ${updated.content}  `,
                        },
                    },
                );

                const saveButton =
                    within(
                        secondArticle,
                    ).getByRole(
                        "button",
                        {
                            name: "저장",
                        },
                    );

                await view.user.click(
                    saveButton,
                );

                await waitFor(() => {
                    expect(
                        bodies,
                    ).toHaveLength(1);
                });

                expect(
                    secondEditor,
                ).toBeDisabled();

                expect(
                    saveButton,
                ).toBeDisabled();

                expect(
                    commentInput(),
                ).toBeDisabled();

                await view.user.click(
                    saveButton,
                );

                expect(
                    bodies,
                ).toEqual([
                    {
                        content:
                            updated.content,
                    },
                ]);

                expect(
                    isValidIdempotencyKey(
                        keys[0],
                    ),
                ).toBe(true);

                gate.release();

                expect(
                    await screen.findByText(updated.content, { selector: "article p" }),
                ).toBeInTheDocument();

                expect(
                    screen.queryByText(
                        ownComment.content,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.getByText(
                        otherComment.content,
                    ),
                ).toBeInTheDocument();

                expectCommentCount(2);

                expect(
                    data.getCommentCalls(),
                ).toBe(1);

                expect(keys).toHaveLength(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "honors deletion confirmation and removes only the selected owned comment",
        async () => {
            const data =
                registerInitialData();

            const gate = createGate();

            const confirmSpy =
                vi.spyOn(
                    window,
                    "confirm",
                )
                    .mockReturnValueOnce(false)
                    .mockReturnValue(true);

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.delete(
                    apiUrl(
                        `/comments/${ownComment.id}`,
                    ),
                    async ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        keys.push(
                            request.headers.get(
                                "Idempotency-Key",
                            ),
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(null),
                        );
                    },
                ),
            );

            try {
                const view =
                    renderCommentPage();

                await waitForPost();

                const deleteButton =
                    within(
                        commentArticle(
                            ownComment.content,
                        ),
                    ).getByRole(
                        "button",
                        {
                            name: "삭제",
                        },
                    );

                await view.user.click(
                    deleteButton,
                );

                expect(
                    confirmSpy,
                ).toHaveBeenCalledTimes(1);

                expect(keys).toHaveLength(0);

                expectCommentCount(2);

                await view.user.click(
                    deleteButton,
                );

                await waitFor(() => {
                    expect(keys).toHaveLength(1);
                });

                expect(
                    deleteButton,
                ).toBeDisabled();

                expect(
                    commentInput(),
                ).toBeDisabled();

                await view.user.click(
                    deleteButton,
                );

                expect(keys).toHaveLength(1);

                expect(
                    confirmSpy,
                ).toHaveBeenCalledTimes(2);

                expectCommentCount(2);

                gate.release();

                await waitFor(() => {
                    expect(
                        screen.queryByText(
                            ownComment.content,
                        ),
                    ).not.toBeInTheDocument();
                });

                expect(
                    screen.getByText(
                        otherComment.content,
                    ),
                ).toBeInTheDocument();

                expectCommentCount(1);

                expect(
                    isValidIdempotencyKey(
                        keys[0],
                    ),
                ).toBe(true);

                expect(
                    data.getPostCalls(),
                ).toBe(1);

                expect(
                    data.getCommentCalls(),
                ).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
                confirmSpy.mockRestore();
            }
        },
    );
});