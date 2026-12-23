import {
    describe,
    expect,
    it,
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

import PostPage from "../../../src/pages/PostPage";
import PostWritePage from "../../../src/pages/PostWritePage";
import PostCard from "../../../src/components/post/PostCard";

import type {
    Post,
    CreatePostRequest,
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
    createAuthenticatedSession,
    createUser,
    createOtherUser,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
    createHobby,
    createPost,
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

const POST_URL = apiUrl("/posts");

const HOBBY_URL = apiUrl("/hobbies");

const PRIVATE_ERROR =
    "synthetic internal post database details";

const LIST_LOADING =
    "게시글을 불러오는 중입니다...";

const LIST_ERROR =
    "게시글을 불러오지 못했습니다.";

const LIST_EMPTY =
    "아직 게시글이 없습니다.";

const VALIDATION_ERROR =
    "취미, 제목, 내용을 모두 입력해주세요.";

const ownPost = createPost({
    id: 501,
    title: "My reading post",
    user: createUser(),
    commentCount: 0,
});

const otherPost = createPost({
    id: 502,
    title: "Other hiking post",
    content: "Sharing a mountain activity.",
    user: createOtherUser(),
    hobby: {
        id: 202,
        name: "Hiking",
    },
    commentCount: 3,
});

const hobbies = [
    createHobby(),
    createHobby({
        id: 202,
        name: "Hiking",
    }),
];

const validPayload: CreatePostRequest = {
    hobbyId: 202,
    title: "New hiking post",
    content: "Completed a mountain activity.",
};

const createdPost = createPost({
    id: 503,
    title: validPayload.title,
    content: validPayload.content,
    hobby: {
        id: 202,
        name: "Hiking",
    },
    commentCount: 0,
});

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

function PostRoutes() {
    return (
        <>
            <LocationProbe />

            <Routes>
                <Route
                    path="/posts"
                    element={<PostPage />}
                />

                <Route
                    path="/posts/write"
                    element={<PostWritePage />}
                />

                <Route
                    path="/posts/:postId/comments"
                    element={
                        <h1>Test Comments</h1>
                    }
                />
            </Routes>
        </>
    );
}

function renderPostRoutes(
    path: "/posts" | "/posts/write",
) {
    return renderWithProviders(
        <PostRoutes />,
        {
            initialEntries: [path],
            auth: createAuthenticatedSession(),
        },
    );
}

function expectPath(path: string) {
    expect(
        screen.getByTestId("current-path"),
    ).toHaveTextContent(path);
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

function registerPostList(
    posts: Post[] = [ownPost, otherPost],
) {
    let calls = 0;

    mockServer.use(
        http.get(
            POST_URL,
            ({ request }) => {
                calls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(posts),
                );
            },
        ),
    );

    return {
        getCalls: () => calls,
    };
}

function registerHobbyList(
    list = hobbies,
) {
    let calls = 0;

    mockServer.use(
        http.get(
            HOBBY_URL,
            ({ request }) => {
                calls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(list),
                );
            },
        ),
    );

    return {
        getCalls: () => calls,
    };
}

function postFields() {
    return {
        hobby: screen.getByLabelText(/^취미$/),
        title: screen.getByLabelText(/^제목$/),
        content: screen.getByLabelText(/^내용$/),
    };
}

function fillPostForm(
    payload: CreatePostRequest =
        validPayload,
) {
    const fields = postFields();

    fireEvent.change(fields.hobby, {
        target: {
            value:
                payload.hobbyId === 0
                    ? ""
                    : String(payload.hobbyId),
        },
    });

    fireEvent.change(fields.title, {
        target: {
            value: payload.title,
        },
    });

    fireEvent.change(fields.content, {
        target: {
            value: payload.content,
        },
    });
}

function expectFormValues(
    payload: CreatePostRequest,
) {
    const fields = postFields();

    expect(
        fields.hobby,
    ).toHaveValue(
        String(payload.hobbyId),
    );

    expect(
        fields.title,
    ).toHaveValue(payload.title);

    expect(
        fields.content,
    ).toHaveValue(payload.content);
}

function submitButton() {
    return screen.getByRole(
        "button",
        {
            name: /^작성 완료$/,
        },
    );
}

function cancelButton() {
    return screen.getByRole(
        "button",
        {
            name: /^취소$/,
        },
    );
}

async function waitForHobbies() {
    await screen.findByRole(
        "option",
        {
            name: "Hiking",
        },
    );
}

function expectFormEnabled() {
    for (
        const field of Object.values(
            postFields(),
        )
    ) {
        expect(field).toBeEnabled();
    }

    expect(
        submitButton(),
    ).toBeEnabled();

    expect(
        cancelButton(),
    ).toBeEnabled();
}

function expectFormDisabled() {
    for (
        const field of Object.values(
            postFields(),
        )
    ) {
        expect(field).toBeDisabled();
    }

    expect(
        cancelButton(),
    ).toBeDisabled();
}

function getPostCard(
    title: string,
): HTMLElement {
    const article = screen.getByRole(
        "heading",
        { name: title },
    ).closest("article");

    if (!article) {
        throw new Error(
            `Post card not found: ${title}`,
        );
    }

    return article;
}

describe("PostCard component", () => {
    it.each([
        ownPost,
        otherPost,
    ])(
        "renders post $id and its comments link",
        post => {
            renderWithProviders(
                <PostCard post={post} />,
                {
                    auth:
                        createAuthenticatedSession(),
                },
            );

            const article =
                screen.getByRole("article");

            expect(
                within(article).getByRole(
                    "heading",
                    {
                        name: post.title,
                    },
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    post.content,
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    post.hobby.name,
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    post.user.nickname,
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    `💬 댓글 ${post.commentCount}`,
                ),
            ).toBeInTheDocument();

            expect(
                within(article).getByText(
                    new Date(
                        post.createdAt,
                    ).toLocaleDateString(
                        "ko-KR",
                    ),
                ),
            ).toBeInTheDocument();

            expect(
                within(article).queryByText(
                    post.user.email,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.getByRole("link"),
            ).toHaveAttribute(
                "href",
                `/posts/${post.id}/comments`,
            );
        },
    );
});

describe("PostPage list lifecycle", () => {
    it(
        "renders the loading state and then the actual post cards",
        async () => {
            const gate = createGate();

            let calls = 0;

            mockServer.use(
                http.get(
                    POST_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse([
                                ownPost,
                                otherPost,
                            ]),
                        );
                    },
                ),
            );

            try {
                const view =
                    renderPostRoutes("/posts");

                await waitFor(() => {
                    expect(calls).toBe(1);
                });

                expect(
                    screen.getByText(
                        LIST_LOADING,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryAllByRole(
                        "article",
                    ),
                ).toHaveLength(0);

                expect(
                    screen.queryByText(
                        LIST_EMPTY,
                    ),
                ).not.toBeInTheDocument();

                gate.release();

                await screen.findByRole(
                    "heading",
                    {
                        name: ownPost.title,
                    },
                );

                expect(
                    screen.getAllByRole(
                        "article",
                    ),
                ).toHaveLength(2);

                expect(
                    screen.queryByText(
                        LIST_LOADING,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    within(
                        getPostCard(
                            ownPost.title,
                        ),
                    ).getByText(
                        "💬 댓글 0",
                    ),
                ).toBeInTheDocument();

                expect(
                    within(
                        getPostCard(
                            otherPost.title,
                        ),
                    ).getByText(
                        "💬 댓글 3",
                    ),
                ).toBeInTheDocument();

                await view.user.click(
                    screen.getByRole(
                        "heading",
                        {
                            name:
                                otherPost.title,
                        },
                    ),
                );

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name:
                                "Test Comments",
                        },
                    ),
                ).toBeInTheDocument();

                expectPath(
                    `/posts/${otherPost.id}/comments`,
                );

                expect(calls).toBe(1);
                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders the empty post list",
        async () => {
            const list =
                registerPostList([]);

            renderPostRoutes("/posts");

            expect(
                await screen.findByText(
                    LIST_EMPTY,
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryAllByRole(
                    "article",
                ),
            ).toHaveLength(0);

            expect(
                screen.queryByText(
                    LIST_LOADING,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.getByRole("link", {
                    name: "글쓰기",
                }),
            ).toBeInTheDocument();

            expect(list.getCalls()).toBe(1);
        },
    );

    it.each([
        "server",
        "network",
    ] as const)(
        "handles a %s list failure without exposing internal details",
        async failure => {
            let calls = 0;

            mockServer.use(
                http.get(
                    POST_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        if (
                            failure ===
                            "network"
                        ) {
                            return mockNetworkError();
                        }

                        return mockApiError(
                            500,
                            "INTERNAL_SERVER_ERROR",
                            PRIVATE_ERROR,
                        );
                    },
                ),
            );

            renderPostRoutes("/posts");

            expect(
                await screen.findByText(
                    LIST_ERROR,
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    LIST_LOADING,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    LIST_EMPTY,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryAllByRole(
                    "article",
                ),
            ).toHaveLength(0);

            expect(calls).toBe(1);
            expectAuthenticated();
        },
    );
});

describe("PostWritePage validation", () => {
    const invalidCases: Array<{
        name: string;
        override: Partial<CreatePostRequest>;
        field:
            | "hobby"
            | "title"
            | "content";
        native: boolean;
    }> = [
        {
            name: "missing hobby",
            override: {
                hobbyId: 0,
            },
            field: "hobby",
            native: true,
        },
        {
            name: "missing title",
            override: {
                title: "",
            },
            field: "title",
            native: true,
        },
        {
            name: "missing content",
            override: {
                content: "",
            },
            field: "content",
            native: true,
        },
        {
            name: "whitespace title",
            override: {
                title: "   ",
            },
            field: "title",
            native: false,
        },
        {
            name: "whitespace content",
            override: {
                content: "   ",
            },
            field: "content",
            native: false,
        },
    ];

    it.each(invalidCases)(
        "blocks $name without sending a POST request",
        async ({
            override,
            field,
            native,
        }) => {
            registerHobbyList();

            let calls = 0;

            mockServer.use(
                http.post(POST_URL, () => {
                    calls += 1;

                    return mockJson(
                        createApiResponse(
                            createdPost,
                        ),
                        201,
                    );
                }),
            );

            const view =
                renderPostRoutes(
                    "/posts/write",
                );

            await waitForHobbies();

            fillPostForm({
                ...validPayload,
                ...override,
            });

            if (native) {
                expect(
                    postFields()[field],
                ).toBeInvalid();
            }

            await view.user.click(
                submitButton(),
            );

            if (!native) {
                expect(
                    screen.getByText(
                        VALIDATION_ERROR,
                    ),
                ).toBeInTheDocument();
            }

            expect(calls).toBe(0);

            expectFormEnabled();

            expectPath("/posts/write");

            expectAuthenticated();
        },
    );
});

describe("PostWritePage hobby lifecycle", () => {
    it(
        "shows a safe hobby loading failure",
        async () => {
            mockServer.use(
                http.get(
                    HOBBY_URL,
                    ({ request }) => {
                        expectAuthorization(
                            request,
                        );

                        return mockApiError(
                            500,
                            "INTERNAL_SERVER_ERROR",
                            PRIVATE_ERROR,
                        );
                    },
                ),
            );

            renderPostRoutes(
                "/posts/write",
            );

            expect(
                await screen.findByText(
                    "취미 목록을 불러오지 못했습니다.",
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryByText(
                    PRIVATE_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(
                within(
                    postFields().hobby,
                ).getAllByRole("option"),
            ).toHaveLength(1);

            expect(
                postFields().hobby,
            ).toBeInvalid();

            expectPath("/posts/write");
        },
    );

    it(
        "prevents creation when the hobby list is empty",
        async () => {
            const list =
                registerHobbyList([]);

            let calls = 0;

            mockServer.use(
                http.post(POST_URL, () => {
                    calls += 1;

                    return mockJson(
                        createApiResponse(
                            createdPost,
                        ),
                        201,
                    );
                }),
            );

            const view =
                renderPostRoutes(
                    "/posts/write",
                );

            await waitFor(() => {
                expect(
                    list.getCalls(),
                ).toBe(1);
            });

            fillPostForm({
                ...validPayload,
                hobbyId: 0,
            });

            expect(
                within(
                    postFields().hobby,
                ).getAllByRole("option"),
            ).toHaveLength(1);

            expect(
                postFields().hobby,
            ).toBeInvalid();

            await view.user.click(
                submitButton(),
            );

            expect(calls).toBe(0);

            expectPath("/posts/write");
        },
    );
});

describe("Post form navigation", () => {
    it(
        "navigates from the post list to the real write form",
        async () => {
            const posts =
                registerPostList();

            const hobbyList =
                registerHobbyList();

            const view =
                renderPostRoutes("/posts");

            await screen.findByRole(
                "heading",
                {
                    name: ownPost.title,
                },
            );

            await view.user.click(
                screen.getByRole(
                    "link",
                    {
                        name: "글쓰기",
                    },
                ),
            );

            expect(
                await screen.findByRole(
                    "heading",
                    {
                        name: "게시글 작성",
                    },
                ),
            ).toBeInTheDocument();

            await waitForHobbies();

            expectPath("/posts/write");

            expect(
                postFields().title,
            ).toHaveValue("");

            expect(
                postFields().content,
            ).toHaveValue("");

            expect(
                posts.getCalls(),
            ).toBe(1);

            expect(
                hobbyList.getCalls(),
            ).toBe(1);
        },
    );

    it(
        "cancels an unsaved draft without calling the create API",
        async () => {
            registerHobbyList();

            const list =
                registerPostList();

            let createCalls = 0;

            mockServer.use(
                http.post(POST_URL, () => {
                    createCalls += 1;

                    return mockJson(
                        createApiResponse(
                            createdPost,
                        ),
                        201,
                    );
                }),
            );

            const view =
                renderPostRoutes(
                    "/posts/write",
                );

            await waitForHobbies();

            fillPostForm();

            await view.user.click(
                cancelButton(),
            );

            expect(
                await screen.findByRole(
                    "heading",
                    {
                        name: ownPost.title,
                    },
                ),
            ).toBeInTheDocument();

            expectPath("/posts");

            expect(createCalls).toBe(0);

            expect(list.getCalls()).toBe(1);
        },
    );
});

describe("Post creation lifecycle", () => {
    it(
        "trims user input, creates a single post and reloads the actual post list",
        async () => {
            const hobbyList =
                registerHobbyList();

            const gate = createGate();

            let listCalls = 0;

            let storedPosts = [
                ownPost,
                otherPost,
            ];

            const bodies: unknown[] = [];

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.get(
                    POST_URL,
                    ({ request }) => {
                        listCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse(
                                storedPosts,
                            ),
                        );
                    },
                ),

                http.post(
                    POST_URL,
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

                        storedPosts = [
                            createdPost,
                            ...storedPosts,
                        ];

                        return mockJson(
                            createApiResponse(
                                createdPost,
                            ),
                            201,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderPostRoutes(
                        "/posts/write",
                    );

                await waitForHobbies();

                const rawPayload = {
                    ...validPayload,
                    title:
                        `  ${validPayload.title}  `,
                    content:
                        `  ${validPayload.content}  `,
                };

                fillPostForm(rawPayload);

                await view.user.click(
                    submitButton(),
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
                            name: "작성 중...",
                        },
                    );

                expect(
                    pendingButton,
                ).toBeDisabled();

                expectFormDisabled();

                expectFormValues(rawPayload);

                expectPath("/posts/write");

                expect(listCalls).toBe(0);

                expect(
                    storedPosts,
                ).toHaveLength(2);

                await view.user.click(
                    pendingButton,
                );

                await view.user.click(
                    cancelButton(),
                );

                expect(bodies).toHaveLength(1);

                expect(keys).toHaveLength(1);

                expect(
                    isValidIdempotencyKey(
                        keys[0],
                    ),
                ).toBe(true);

                expect(
                    bodies,
                ).toEqual([validPayload]);

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name:
                                createdPost.title,
                        },
                    ),
                ).toBeInTheDocument();

                expectPath("/posts");

                expect(
                    screen.getAllByRole(
                        "article",
                    ),
                ).toHaveLength(3);

                expect(
                    screen.getAllByRole(
                        "heading",
                        {
                            name:
                                createdPost.title,
                        },
                    ),
                ).toHaveLength(1);

                expect(
                    within(
                        getPostCard(
                            createdPost.title,
                        ),
                    ).getByText(
                        validPayload.content,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.getByRole(
                        "heading",
                        {
                            name: ownPost.title,
                        },
                    ),
                ).toBeInTheDocument();

                expect(listCalls).toBe(1);

                expect(
                    hobbyList.getCalls(),
                ).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "preserves the draft and idempotency key after a failed request",
        async () => {
            registerHobbyList();

            const gate = createGate();

            let listCalls = 0;

            const bodies: unknown[] = [];

            const keys: Array<
                string | null
            > = [];

            mockServer.use(
                http.get(
                    POST_URL,
                    ({ request }) => {
                        listCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        return mockJson(
                            createApiResponse([
                                createdPost,
                                ownPost,
                                otherPost,
                            ]),
                        );
                    },
                ),

                http.post(
                    POST_URL,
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
                                createdPost,
                            ),
                            201,
                        );
                    },
                ),
            );

            try {
                const view =
                    renderPostRoutes(
                        "/posts/write",
                    );

                await waitForHobbies();

                fillPostForm();

                await view.user.click(
                    submitButton(),
                );

                const errorPattern =
                    /서버 오류가 발생했습니다\./;

                expect(
                    await screen.findByText(
                        errorPattern,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryByText(
                        PRIVATE_ERROR,
                    ),
                ).not.toBeInTheDocument();

                expectFormValues(
                    validPayload,
                );

                expectFormEnabled();

                expectPath("/posts/write");

                expect(keys).toHaveLength(1);

                expect(listCalls).toBe(0);

                await view.user.click(
                    submitButton(),
                );

                await waitFor(() => {
                    expect(
                        keys,
                    ).toHaveLength(2);

                    expect(
                        bodies,
                    ).toHaveLength(2);
                });

                expect(
                    screen.queryByText(
                        errorPattern,
                    ),
                ).not.toBeInTheDocument();

                expectFormDisabled();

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
                    validPayload,
                    validPayload,
                ]);

                gate.release();

                expect(
                    await screen.findByRole(
                        "heading",
                        {
                            name:
                                createdPost.title,
                        },
                    ),
                ).toBeInTheDocument();

                expectPath("/posts");

                expect(
                    screen.getAllByRole(
                        "article",
                    ),
                ).toHaveLength(3);

                expect(
                    screen.getAllByRole(
                        "heading",
                        {
                            name:
                                createdPost.title,
                        },
                    ),
                ).toHaveLength(1);

                expect(listCalls).toBe(1);

                expect(keys).toHaveLength(2);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );
});