import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    screen,
    waitFor,
    within,
} from "@testing-library/react";

import { http } from "msw";

import HobbyPage from "../../../src/pages/HobbyPage";

import HobbyCard from "../../../src/components/hobby/HobbyCard";

import type {
    Hobby,
} from "../../../src/api/hobby";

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

const HOBBY_URL = apiUrl("/hobbies");

const LOADING_MESSAGE =
    "취미 목록을 불러오는 중입니다...";

const EMPTY_MESSAGE =
    "등록된 취미가 없습니다.";

const LIST_ERROR =
    "취미 목록을 불러오지 못했습니다.";

const MUTATION_ERROR =
    "취미 선택 상태를 변경하지 못했습니다.";

const PRIVATE_ERROR =
    "synthetic internal hobby database error";

const PINNED_LABEL = "✓ 선택됨";
const UNPINNED_LABEL = "+ 선택하기";

function createHobbies(): Hobby[] {
    return [
        createHobby({
            id: 201,
            name: "Reading",
            description: "Reading books",
            isPinned: true,
        }),
        createHobby({
            id: 202,
            name: "Hiking",
            description: "Mountain activities",
            isPinned: false,
        }),
        createHobby({
            id: 203,
            name: "Drawing",
            description: null,
            isPinned: false,
        }),
    ];
}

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

function expectAuthenticated() {
    expect(
        getAuthState().status,
    ).toBe("authenticated");

    expect(
        getAccessToken(),
    ).toBe(TEST_ACCESS_TOKEN);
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

function registerHobbyList(
    hobbies: Hobby[] = createHobbies(),
) {
    let calls = 0;

    mockServer.use(
        http.get(
            HOBBY_URL,
            ({ request }) => {
                calls += 1;

                expectAuthorization(request);

                return mockJson(
                    createApiResponse(hobbies),
                );
            },
        ),
    );

    return {
        getCalls: () => calls,
    };
}

function renderHobbyPage() {
    return renderWithProviders(
        <HobbyPage />,
        {
            initialEntries: ["/hobbies"],
            auth: createAuthenticatedSession(),
        },
    );
}

function card(name: string): HTMLElement {
    const heading = screen.getByRole(
        "heading",
        { name },
    );

    const article = heading.closest("article");

    if (!article) {
        throw new Error(
            `Hobby article not found: ${name}`,
        );
    }

    return article;
}

function hobbyButton(name: string) {
    return within(
        card(name),
    ).getByRole("button");
}

function expectPinned(
    name: string,
    pinned: boolean,
) {
    expect(
        hobbyButton(name),
    ).toHaveTextContent(
        pinned
            ? PINNED_LABEL
            : UNPINNED_LABEL,
    );
}

function expectPinnedCount(
    count: number,
) {
    expect(
        screen.getByText(`${count}개`, {
            exact: true,
        }),
    ).toBeInTheDocument();
}

async function waitForHobbies() {
    await screen.findByRole(
        "heading",
        {
            name: "Reading",
        },
    );

    expect(
        screen.getAllByRole("article"),
    ).toHaveLength(3);
}

describe("HobbyCard component", () => {
    it.each([
        {
            pinned: false,
            label: UNPINNED_LABEL,
        },
        {
            pinned: true,
            label: PINNED_LABEL,
        },
    ])(
        "renders hobby information with pinned=$pinned and handles clicks",
        async ({ pinned, label }) => {
            const onTogglePin = vi.fn();

            const view = renderWithProviders(
                <HobbyCard
                    name="Reading"
                    description="Reading books"
                    isPinned={pinned}
                    onTogglePin={onTogglePin}
                />,
            );

            expect(
                screen.getByRole("heading", {
                    name: "Reading",
                }),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    "Reading books",
                ),
            ).toBeInTheDocument();

            const button =
                screen.getByRole("button", {
                    name: label,
                });

            expect(button).toBeEnabled();

            expect(
                onTogglePin,
            ).not.toHaveBeenCalled();

            await view.user.click(button);

            expect(
                onTogglePin,
            ).toHaveBeenCalledTimes(1);
        },
    );

    it(
        "renders a fallback for a missing hobby description",
        () => {
            renderWithProviders(
                <HobbyCard
                    name="Drawing"
                    description={null}
                    isPinned={false}
                    onTogglePin={vi.fn()}
                />,
            );

            expect(
                screen.getByRole("heading", {
                    name: "Drawing",
                }),
            ).toBeInTheDocument();

            expect(
                screen.getByText(
                    "아직 등록된 취미 설명이 없습니다.",
                ),
            ).toBeInTheDocument();

            expect(
                screen.getByRole("button", {
                    name: UNPINNED_LABEL,
                }),
            ).toBeEnabled();
        },
    );
});

describe("HobbyPage list lifecycle", () => {
    it(
        "shows loading until the authenticated hobby list is received",
        async () => {
            const gate = createGate();

            let calls = 0;

            mockServer.use(
                http.get(
                    HOBBY_URL,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(
                                createHobbies(),
                            ),
                        );
                    },
                ),
            );

            try {
                renderHobbyPage();

                await waitFor(() => {
                    expect(calls).toBe(1);
                });

                expect(
                    screen.getByText(
                        LOADING_MESSAGE,
                    ),
                ).toBeInTheDocument();

                expect(
                    screen.queryAllByRole(
                        "article",
                    ),
                ).toHaveLength(0);

                expect(
                    screen.queryByText(
                        EMPTY_MESSAGE,
                    ),
                ).not.toBeInTheDocument();

                gate.release();

                await waitForHobbies();

                expect(
                    screen.queryByText(
                        LOADING_MESSAGE,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.getByRole("heading", {
                        name: "취미 둘러보기 · 새로운 취미를 발견하세요",
                    }),
                ).toBeInTheDocument();

                expect(
                    within(
                        card("Reading"),
                    ).getByText(
                        "Reading books",
                    ),
                ).toBeInTheDocument();

                expect(
                    within(
                        card("Hiking"),
                    ).getByText(
                        "Mountain activities",
                    ),
                ).toBeInTheDocument();

                expect(
                    within(
                        card("Drawing"),
                    ).getByText(
                        "아직 등록된 취미 설명이 없습니다.",
                    ),
                ).toBeInTheDocument();

                expectPinned("Reading", true);
                expectPinned("Hiking", false);
                expectPinned("Drawing", false);

                expectPinnedCount(1);

                expect(calls).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "renders the empty list and zero selected hobbies",
        async () => {
            const list = registerHobbyList([]);

            renderHobbyPage();

            expect(
                await screen.findByText(
                    EMPTY_MESSAGE,
                ),
            ).toBeInTheDocument();

            expect(
                screen.queryAllByRole("article"),
            ).toHaveLength(0);

            expectPinnedCount(0);

            expect(
                screen.queryByText(
                    LOADING_MESSAGE,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryByText(
                    LIST_ERROR,
                ),
            ).not.toBeInTheDocument();

            expect(list.getCalls()).toBe(1);

            expectAuthenticated();
        },
    );

    it.each([
        "server",
        "network",
    ] as const)(
        "handles a %s list failure without revealing internal details",
        async failure => {
            let calls = 0;

            mockServer.use(
                http.get(
                    HOBBY_URL,
                    ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        if (
                            failure === "network"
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

            renderHobbyPage();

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
                    LOADING_MESSAGE,
                ),
            ).not.toBeInTheDocument();

            expect(
                screen.queryAllByRole("article"),
            ).toHaveLength(0);

            expectPinnedCount(0);

            expect(calls).toBe(1);

            expectAuthenticated();
        },
    );
});

describe("HobbyPage pin mutations", () => {
    const mutationCases = [
        {
            name: "pin",
            hobbyName: "Hiking",
            hobbyId: 202,
            initialPinned: false,
            finalPinned: true,
            finalCount: 2,
            method: "POST",
        },
        {
            name: "unpin",
            hobbyName: "Reading",
            hobbyId: 201,
            initialPinned: true,
            finalPinned: false,
            finalCount: 0,
            method: "DELETE",
        },
    ] as const;

    it.each(mutationCases)(
        "executes $name once, blocks repeat clicks and updates only the target",
        async ({
            hobbyName,
            hobbyId,
            initialPinned,
            finalPinned,
            finalCount,
            method,
        }) => {
            const list = registerHobbyList();

            const gate = createGate();

            let calls = 0;

            const methods: string[] = [];

            const url = apiUrl(
                `/hobbies/${hobbyId}/pin`,
            );

            const handler =
                method === "POST"
                    ? http.post
                    : http.delete;

            mockServer.use(
                handler(
                    url,
                    async ({ request }) => {
                        calls += 1;

                        methods.push(
                            request.method,
                        );

                        expectAuthorization(
                            request,
                        );

                        await gate.promise;

                        return mockJson(
                            createApiResponse(null),
                        );
                    },
                ),
            );

            try {
                const view = renderHobbyPage();

                await waitForHobbies();

                expectPinned(
                    hobbyName,
                    initialPinned,
                );

                expectPinnedCount(1);

                const originalButton =
                    hobbyButton(hobbyName);

                await view.user.click(
                    originalButton,
                );

                await waitFor(() => {
                    expect(calls).toBe(1);
                });

                expectPinned(
                    hobbyName,
                    initialPinned,
                );

                expectPinnedCount(1);

                await view.user.click(
                    originalButton,
                );

                await view.user.click(
                    originalButton,
                );

                expect(calls).toBe(1);

                gate.release();

                await waitFor(() => {
                    expectPinned(
                        hobbyName,
                        finalPinned,
                    );

                    expectPinnedCount(
                        finalCount,
                    );
                });

                if (hobbyName === "Hiking") {
                    expectPinned(
                        "Reading",
                        true,
                    );
                } else {
                    expectPinned(
                        "Hiking",
                        false,
                    );
                }

                expectPinned(
                    "Drawing",
                    false,
                );

                expect(methods).toEqual([
                    method,
                ]);

                expect(calls).toBe(1);

                expect(list.getCalls()).toBe(1);

                expect(
                    screen.queryByText(
                        MUTATION_ERROR,
                    ),
                ).not.toBeInTheDocument();

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it.each(mutationCases)(
        "preserves the original state after failed $name and allows retry",
        async ({
            hobbyName,
            hobbyId,
            initialPinned,
            finalPinned,
            finalCount,
            method,
        }) => {
            const list = registerHobbyList();

            const gate = createGate();

            let calls = 0;

            const url = apiUrl(
                `/hobbies/${hobbyId}/pin`,
            );

            const handler =
                method === "POST"
                    ? http.post
                    : http.delete;

            mockServer.use(
                handler(
                    url,
                    async ({ request }) => {
                        calls += 1;

                        expectAuthorization(
                            request,
                        );

                        if (calls === 1) {
                            if (
                                method === "POST"
                            ) {
                                return mockApiError(
                                    500,
                                    "INTERNAL_SERVER_ERROR",
                                    PRIVATE_ERROR,
                                );
                            }

                            return mockNetworkError();
                        }

                        await gate.promise;

                        return mockJson(
                            createApiResponse(null),
                        );
                    },
                ),
            );

            try {
                const view = renderHobbyPage();

                await waitForHobbies();

                await view.user.click(
                    hobbyButton(hobbyName),
                );

                expect(
                    await screen.findByText(
                        MUTATION_ERROR,
                    ),
                ).toBeInTheDocument();

                expectPinned(
                    hobbyName,
                    initialPinned,
                );

                expectPinnedCount(1);

                expect(
                    screen.queryByText(
                        PRIVATE_ERROR,
                    ),
                ).not.toBeInTheDocument();

                expect(
                    screen.getAllByRole(
                        "article",
                    ),
                ).toHaveLength(3);

                expect(calls).toBe(1);

                await view.user.click(
                    hobbyButton(hobbyName),
                );

                await waitFor(() => {
                    expect(calls).toBe(2);
                });

                expect(
                    screen.queryByText(
                        MUTATION_ERROR,
                    ),
                ).not.toBeInTheDocument();

                expectPinned(
                    hobbyName,
                    initialPinned,
                );

                gate.release();

                await waitFor(() => {
                    expectPinned(
                        hobbyName,
                        finalPinned,
                    );

                    expectPinnedCount(
                        finalCount,
                    );
                });

                expectPinned(
                    "Drawing",
                    false,
                );

                expect(calls).toBe(2);

                expect(list.getCalls()).toBe(1);

                expectAuthenticated();
            } finally {
                gate.release();
            }
        },
    );

    it(
        "preserves independent hobby updates when two requests overlap",
        async () => {
            const list = registerHobbyList();

            const pinGate = createGate();
            const unpinGate = createGate();

            let pinCalls = 0;
            let unpinCalls = 0;

            mockServer.use(
                http.post(
                    apiUrl("/hobbies/202/pin"),
                    async ({ request }) => {
                        pinCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await pinGate.promise;

                        return mockJson(
                            createApiResponse(null),
                        );
                    },
                ),

                http.delete(
                    apiUrl("/hobbies/201/pin"),
                    async ({ request }) => {
                        unpinCalls += 1;

                        expectAuthorization(
                            request,
                        );

                        await unpinGate.promise;

                        return mockJson(
                            createApiResponse(null),
                        );
                    },
                ),
            );

            try {
                const view = renderHobbyPage();

                await waitForHobbies();

                await view.user.click(
                    hobbyButton("Hiking"),
                );

                await waitFor(() => {
                    expect(pinCalls).toBe(1);
                });

                await view.user.click(
                    hobbyButton("Reading"),
                );
                // 200-3: target-specific overlapping request regression
                expect(hobbyButton("Hiking")).toBeDisabled();
                expect(hobbyButton("Reading")).toBeDisabled();

                await view.user.click(
                    hobbyButton("Hiking"),
                );
                await view.user.click(
                    hobbyButton("Reading"),
                );

                expect(hobbyButton("Hiking")).toBeDisabled();
                expect(hobbyButton("Reading")).toBeDisabled();


                await waitFor(() => {
                    expect(unpinCalls).toBe(1);
                });

                expectPinned("Reading", true);
                expectPinned("Hiking", false);

                expectPinnedCount(1);

                unpinGate.release();

                await waitFor(() => {
                    expectPinned(
                        "Reading",
                        false,
                    );

                    expectPinnedCount(0);
                });

                expectPinned(
                    "Hiking",
                    false,
                );

                pinGate.release();

                await waitFor(() => {
                    expectPinned(
                        "Hiking",
                        true,
                    );

                    expectPinnedCount(1);
                });

                expectPinned(
                    "Reading",
                    false,
                );

                expectPinned(
                    "Drawing",
                    false,
                );

                expect(pinCalls).toBe(1);
                expect(unpinCalls).toBe(1);

                expect(list.getCalls()).toBe(1);

                expectAuthenticated();
            } finally {
                pinGate.release();
                unpinGate.release();
            }
        },
    );
});