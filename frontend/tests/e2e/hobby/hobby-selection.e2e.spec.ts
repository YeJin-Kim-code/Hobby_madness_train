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

test.use({
    serviceWorkers: "block",
});

interface HobbyView {
    id: number;
    name: string;
    description: string | null;
    isPinned: boolean;
}

async function readHobbyResponse(
    response: Response,
): Promise<HobbyView[]> {
    expect(response.status())
        .toBe(200);

    const body = await response.json();

    expect(Array.isArray(body.data))
        .toBe(true);

    expect(body.data.length)
        .toBeGreaterThanOrEqual(2);

    return body.data as HobbyView[];
}

async function openHobbyPage(
    page: Page,
): Promise<HobbyView[]> {
    const [response] = await Promise.all([
        page.waitForResponse(
            response =>
                matchesApiResponse(
                    response,
                    "GET",
                    "/api/hobbies",
                ),
        ),

        page.getByRole("link", {
            name: "취미 둘러보기",
            exact: true,
        }).first().click(),
    ]);

    const hobbies =
        await readHobbyResponse(response);

    await expect(page)
        .toHaveURL(/\/hobbies$/);

    await expect(
        page.getByRole("heading", {
            name: "취미 둘러보기 · 새로운 취미를 발견하세요",
            exact: true,
        }),
    ).toBeVisible();

    await expect(
        page.getByRole("article"),
    ).toHaveCount(hobbies.length);

    return hobbies;
}

async function reloadHobbyPage(
    page: Page,
): Promise<HobbyView[]> {
    const [response] =
        await Promise.all([
            page.waitForResponse(
                response =>
                    matchesApiResponse(
                        response,
                        "GET",
                        "/api/hobbies",
                    ),
            ),

            page.reload({
                waitUntil: "domcontentloaded",
            }),
        ]);

    const hobbies =
        await readHobbyResponse(response);

    await expect(
        page.getByRole("article"),
    ).toHaveCount(hobbies.length);

    return hobbies;
}

function getHobbyCard(
    page: Page,

    hobby: HobbyView,
) {
    return page
        .getByRole("article")
        .filter({
            has: page.getByRole(
                "heading",
                {
                    name: hobby.name,
                    exact: true,
                },
            ),
        });
}

async function expectPinned(
    page: Page,
    hobby: HobbyView,
    pinned: boolean,
): Promise<void> {
    const card =
        getHobbyCard(page, hobby);

    await expect(card)
        .toHaveCount(1);

    await expect(
        card.getByRole(
            "button",
            {
                name: pinned
                    ? "✓ 선택됨"
                    : "+ 선택하기",

                exact: true,
            },
        ),
    ).toBeVisible();
}

async function expectPinnedCount(
    page: Page,

    count: number,
): Promise<void> {
    const summary = page
        .getByText(
            "내가 선택한 취미",
            {
                exact: true,
            },
        )
        .locator("..");

    await expect(
        summary.getByText(
            `${count}개`,
            {
                exact: true,
            },
        ),
    ).toBeVisible();
}

async function toggleHobby(
    page: Page,

    hobby: HobbyView,

    currentlyPinned: boolean,
): Promise<void> {
    const card =
        getHobbyCard(page, hobby);

    await expectPinned(
        page,
        hobby,
        currentlyPinned,
    );

    const [response] =
        await Promise.all([
            page.waitForResponse(
                response =>
                    matchesApiResponse(
                        response,

                        currentlyPinned
                            ? "DELETE"
                            : "POST",

                        `/api/hobbies/${hobby.id}/pin`,
                    ),
            ),

            card.getByRole(
                "button",
                {
                    name: currentlyPinned
                        ? "✓ 선택됨"
                        : "+ 선택하기",

                    exact: true,
                },
            ).click(),
        ]);

    expect(response.ok())
        .toBe(true);

    await expectPinned(
        page,
        hobby,
        !currentlyPinned,
    );
}

function findHobby(
    hobbies: HobbyView[],
    id: number,
): HobbyView {
    const hobby = hobbies.find(
        candidate =>
            candidate.id === id,
    );

    if (!hobby) {
        throw new Error(
            `Expected hobby missing: ${id}`,
        );
    }

    return hobby;
}

function catalogIdentity(
    hobbies: HobbyView[],
) {
    return hobbies
        .map(hobby => ({
            id: hobby.id,
            name: hobby.name,
            description: hobby.description,
        }))
        .sort(
            (first, second) =>
                first.id - second.id,
        );
}

function chooseHobby(
    hobbies: HobbyView[],
    index: number,
): HobbyView {
    const hobby = hobbies[index];

    if (!hobby) {
        throw new Error(
            "Required baseline hobby missing",
        );
    }

    return hobby;
}

test.describe(
    "Real hobby selection lifecycle",

    () => {
        test(
            "pins and unpins a hobby with persistence across browser reloads",

            async ({
                page,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const original =
                    await openHobbyPage(page);

                const hobby =
                    chooseHobby(original, 0);

                expect(
                    original.every(
                        item => !item.isPinned,
                    ),
                ).toBe(true);

                await expectPinnedCount(
                    page,
                    0,
                );

                await toggleHobby(
                    page,
                    hobby,
                    false,
                );

                await expectPinnedCount(
                    page,
                    1,
                );

                const pinned =
                    await reloadHobbyPage(page);

                expect(
                    findHobby(
                        pinned,
                        hobby.id,
                    ).isPinned,
                ).toBe(true);

                expect(
                    catalogIdentity(pinned),
                ).toEqual(
                    catalogIdentity(original),
                );

                await expectPinned(
                    page,
                    hobby,
                    true,
                );

                await expectPinnedCount(
                    page,
                    1,
                );

                await toggleHobby(
                    page,
                    hobby,
                    true,
                );

                await expectPinnedCount(
                    page,
                    0,
                );

                const unpinned =
                    await reloadHobbyPage(page);

                expect(
                    findHobby(
                        unpinned,
                        hobby.id,
                    ).isPinned,
                ).toBe(false);

                expect(
                    catalogIdentity(unpinned),
                ).toEqual(
                    catalogIdentity(original),
                );

                await expectPinned(
                    page,
                    hobby,
                    false,
                );

                await expectPinnedCount(
                    page,
                    0,
                );

                console.log("PASS: Real hobby pin creation");
                console.log("PASS: Pin persistence after reload");
                console.log("PASS: Real hobby unpin deletion");
                console.log("PASS: Unpin persistence after reload");
                console.log("PASS: Original hobby catalog preserved");
            },
        );

        test(
            "changes independent hobby selections without affecting unrelated hobbies",

            async ({
                page,
                registeredAccount,
            }) => {
                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const original =
                    await openHobbyPage(page);

                const first =
                    chooseHobby(original, 0);

                const second =
                    chooseHobby(original, 1);

                expect(first.id)
                    .not.toBe(second.id);

                await toggleHobby(
                    page,
                    first,
                    false,
                );

                await toggleHobby(
                    page,
                    second,
                    false,
                );

                await expectPinnedCount(
                    page,
                    2,
                );

                await toggleHobby(
                    page,
                    first,
                    true,
                );

                await expectPinned(
                    page,
                    first,
                    false,
                );

                await expectPinned(
                    page,
                    second,
                    true,
                );

                await expectPinnedCount(
                    page,
                    1,
                );

                const persisted =
                    await reloadHobbyPage(page);

                const selectedIds =
                    persisted
                        .filter(
                            hobby => hobby.isPinned,
                        )
                        .map(
                            hobby => hobby.id,
                        );

                expect(selectedIds)
                    .toEqual([second.id]);

                expect(
                    catalogIdentity(persisted),
                ).toEqual(
                    catalogIdentity(original),
                );

                await expectPinnedCount(
                    page,
                    1,
                );

                console.log("PASS: Independent hobby selections");
                console.log("PASS: Selected hobby count integrity");
                console.log("PASS: Unrelated hobby selection preserved");
                console.log("PASS: Updated selection persistence");
            },
        );

        test(
            "isolates hobby selections between two independently authenticated users",

            async ({
                page,
                browser,
                registeredAccount,
                accountFactory,
            }) => {
                const secondAccount =
                    await accountFactory();

                expect(secondAccount.id)
                    .not.toBe(
                        registeredAccount.id,
                    );

                await loginThroughUi(
                    page,
                    registeredAccount,
                );

                const firstList =
                    await openHobbyPage(page);

                const hobby =
                    chooseHobby(firstList, 0);

                await toggleHobby(
                    page,
                    hobby,
                    false,
                );

                await expectPinnedCount(
                    page,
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
                        secondPage,
                        secondAccount,
                    );

                    const secondList =
                        await openHobbyPage(
                            secondPage,
                        );

                    const sameHobby =
                        findHobby(
                            secondList,
                            hobby.id,
                        );

                    expect(sameHobby.isPinned)
                        .toBe(false);

                    await expectPinnedCount(
                        secondPage,
                        0,
                    );

                    await toggleHobby(
                        secondPage,
                        sameHobby,
                        false,
                    );

                    await toggleHobby(
                        secondPage,
                        sameHobby,
                        true,
                    );

                    await expectPinnedCount(
                        secondPage,
                        0,
                    );

                    const firstPersisted =
                        await reloadHobbyPage(
                            page,
                        );

                    expect(
                        findHobby(
                            firstPersisted,
                            hobby.id,
                        ).isPinned,
                    ).toBe(true);

                    await expectPinnedCount(
                        page,
                        1,
                    );

                    const secondPersisted =
                        await reloadHobbyPage(
                            secondPage,
                        );

                    expect(
                        findHobby(
                            secondPersisted,
                            hobby.id,
                        ).isPinned,
                    ).toBe(false);

                    await expectPinnedCount(
                        secondPage,
                        0,
                    );

                    expect(
                        catalogIdentity(
                            firstPersisted,
                        ),
                    ).toEqual(
                        catalogIdentity(
                            secondPersisted,
                        ),
                    );

                    console.log("PASS: Independent browser contexts");
                    console.log("PASS: Independent authenticated users");
                    console.log("PASS: Cross-user pin isolation");
                    console.log("PASS: Cross-user unpin isolation");
                    console.log("PASS: Shared hobby catalog integrity");
                } finally {
                    await secondContext.close();
                }
            },
        );
    },
);