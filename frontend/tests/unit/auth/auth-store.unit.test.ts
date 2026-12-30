import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    getAuthState,
    subscribeAuth,
    setAuthenticated,
    setUnauthenticated,
    setInitializing,
} from "../../../src/auth/authStore";

import {
    getAuthGeneration,
} from "../../../src/auth/authGeneration";

import {
    getAccessToken,
} from "../../../src/auth/accessTokenStore";

import type {
    AuthUser,
} from "../../../src/auth/auth.types";

import {
    createUser,
    createOtherUser,
    TEST_ACCESS_TOKEN,
    TEST_REFRESHED_ACCESS_TOKEN,
} from "../../fixtures/user";

const initialModuleState = getAuthState();

const initialModuleToken = getAccessToken();

describe("Authentication state store", () => {
    beforeEach(() => {
        setInitializing();
    });

    afterEach(() => {
        setInitializing();
    });

    describe("state lifecycle", () => {
        it("starts in the initializing state without an access token", () => {
            expect(initialModuleState).toEqual({
                status: "initializing",
                user: null,
            });

            expect(initialModuleToken).toBeNull();

            expect(
                Object.isFrozen(initialModuleState),
            ).toBe(true);
        });

        it("stores a frozen authenticated state and copies the user object", () => {
            const user = {
                ...createUser(),
            };

            const original = {
                ...user,
            };

            setAuthenticated(
                user,
                TEST_ACCESS_TOKEN,
            );

            const state = getAuthState();

            expect(state).toEqual({
                status: "authenticated",
                user: original,
            });

            expect(Object.isFrozen(state))
                .toBe(true);

            expect(Object.isFrozen(state.user))
                .toBe(true);

            expect(state.user)
                .not.toBe(user);

            user.nickname = "Changed external nickname";

            expect(getAuthState().user)
                .toEqual(original);

            expect(getAccessToken())
                .toBe(TEST_ACCESS_TOKEN);
        });

        it("clears authenticated state and access token on unauthentication", () => {
            setAuthenticated(
                createUser(),
                TEST_ACCESS_TOKEN,
            );

            const beforeGeneration =
                getAuthGeneration();

            setUnauthenticated();

            expect(getAuthState()).toEqual({
                status: "unauthenticated",
                user: null,
            });

            expect(getAccessToken())
                .toBeNull();

            expect(getAuthGeneration())
                .toBe(beforeGeneration + 1);

            expect(Object.isFrozen(getAuthState()))
                .toBe(true);
        });

        it("clears the previous session when returning to initialization", () => {
            setAuthenticated(
                createUser(),
                TEST_ACCESS_TOKEN,
            );

            const beforeGeneration =
                getAuthGeneration();

            setInitializing();

            expect(getAuthState()).toEqual({
                status: "initializing",
                user: null,
            });

            expect(getAccessToken())
                .toBeNull();

            expect(getAuthGeneration())
                .toBe(beforeGeneration + 1);
        });

        it("advances authentication generation on every successful state transition", () => {
            const initialGeneration =
                getAuthGeneration();

            setAuthenticated(
                createUser(),
                TEST_ACCESS_TOKEN,
            );

            expect(getAuthGeneration())
                .toBe(initialGeneration + 1);

            setAuthenticated(
                createOtherUser(),
                TEST_REFRESHED_ACCESS_TOKEN,
            );

            expect(getAuthGeneration())
                .toBe(initialGeneration + 2);

            setUnauthenticated();

            expect(getAuthGeneration())
                .toBe(initialGeneration + 3);

            setInitializing();

            expect(getAuthGeneration())
                .toBe(initialGeneration + 4);
        });

        it("replaces the complete authenticated session when switching users", () => {
            const firstUser = createUser();

            const secondUser = createOtherUser();

            setAuthenticated(
                firstUser,
                TEST_ACCESS_TOKEN,
            );

            const firstState = getAuthState();

            setAuthenticated(
                secondUser,
                TEST_REFRESHED_ACCESS_TOKEN,
            );

            expect(getAuthState()).toEqual({
                status: "authenticated",
                user: secondUser,
            });

            expect(getAccessToken())
                .toBe(TEST_REFRESHED_ACCESS_TOKEN);

            expect(getAuthState().user)
                .not.toEqual(firstUser);

            expect(firstState.user)
                .toEqual(firstUser);
        });
    });

    describe("state subscription", () => {
        it("notifies a subscriber after the session and generation are updated", () => {
            const user = createUser();

            const generationBefore =
                getAuthGeneration();

            const listener = vi.fn(() => {
                expect(getAuthState()).toEqual({
                    status: "authenticated",
                    user,
                });

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);

                expect(getAuthGeneration())
                    .toBe(generationBefore + 1);
            });

            const unsubscribe =
                subscribeAuth(listener);

            try {
                expect(listener)
                    .not.toHaveBeenCalled();

                setAuthenticated(
                    user,
                    TEST_ACCESS_TOKEN,
                );

                expect(listener)
                    .toHaveBeenCalledTimes(1);
            } finally {
                unsubscribe();
            }
        });

        it("notifies independent listeners and respects unsubscribe operations", () => {
            const firstListener = vi.fn();
            const secondListener = vi.fn();

            const unsubscribeFirst =
                subscribeAuth(firstListener);

            const unsubscribeSecond =
                subscribeAuth(secondListener);

            try {
                setAuthenticated(
                    createUser(),
                    TEST_ACCESS_TOKEN,
                );

                expect(firstListener)
                    .toHaveBeenCalledTimes(1);

                expect(secondListener)
                    .toHaveBeenCalledTimes(1);

                unsubscribeFirst();
                unsubscribeFirst();

                setUnauthenticated();

                expect(firstListener)
                    .toHaveBeenCalledTimes(1);

                expect(secondListener)
                    .toHaveBeenCalledTimes(2);

                unsubscribeSecond();

                setInitializing();

                expect(secondListener)
                    .toHaveBeenCalledTimes(2);
            } finally {
                unsubscribeFirst();
                unsubscribeSecond();
            }
        });
    });

    describe("invalid authentication input", () => {
        interface InvalidUserCase {
            label: string;
            user: unknown;
        }

        const invalidUsers: InvalidUserCase[] = [
            {
                label: "null user",
                user: null,
            },
            {
                label: "undefined user",
                user: undefined,
            },
            {
                label: "zero user ID",
                user: {
                    ...createUser(),
                    id: 0,
                },
            },
            {
                label: "negative user ID",
                user: {
                    ...createUser(),
                    id: -1,
                },
            },
            {
                label: "fractional user ID",
                user: {
                    ...createUser(),
                    id: 1.5,
                },
            },
            {
                label: "NaN user ID",
                user: {
                    ...createUser(),
                    id: NaN,
                },
            },
            {
                label: "infinite user ID",
                user: {
                    ...createUser(),
                    id: Infinity,
                },
            },
            {
                label: "user ID overflow",
                user: {
                    ...createUser(),
                    id: 2147483648,
                },
            },
            {
                label: "empty email",
                user: {
                    ...createUser(),
                    email: "",
                },
            },
            {
                label: "whitespace-only email",
                user: {
                    ...createUser(),
                    email: "   ",
                },
            },
            {
                label: "email length overflow",
                user: {
                    ...createUser(),
                    email: "a".repeat(255),
                },
            },
            {
                label: "non-string email",
                user: {
                    ...createUser(),
                    email: 123,
                },
            },
            {
                label: "empty nickname",
                user: {
                    ...createUser(),
                    nickname: "",
                },
            },
            {
                label: "whitespace-only nickname",
                user: {
                    ...createUser(),
                    nickname: "   ",
                },
            },
            {
                label: "nickname length overflow",
                user: {
                    ...createUser(),
                    nickname: "a".repeat(31),
                },
            },
            {
                label: "non-string nickname",
                user: {
                    ...createUser(),
                    nickname: 123,
                },
            },
        ];

        it.each(invalidUsers)(
            "rejects $label without modifying the existing authenticated session",
            ({ user }) => {
                setAuthenticated(
                    createUser(),
                    TEST_ACCESS_TOKEN,
                );

                const previousState =
                    getAuthState();

                const previousGeneration =
                    getAuthGeneration();

                const listener = vi.fn();

                const unsubscribe =
                    subscribeAuth(listener);

                try {
                    expect(() => {
                        setAuthenticated(
                            user as AuthUser,
                            TEST_REFRESHED_ACCESS_TOKEN,
                        );
                    }).toThrow(
                        "Invalid authenticated user.",
                    );

                    expect(getAuthState())
                        .toBe(previousState);

                    expect(getAuthGeneration())
                        .toBe(previousGeneration);

                    expect(getAccessToken())
                        .toBe(TEST_ACCESS_TOKEN);

                    expect(listener)
                        .not.toHaveBeenCalled();
                } finally {
                    unsubscribe();
                }
            },
        );

        it("does not partially replace an authenticated session when the new token is invalid", () => {
            setAuthenticated(
                createUser(),
                TEST_ACCESS_TOKEN,
            );

            const previousState =
                getAuthState();

            const previousGeneration =
                getAuthGeneration();

            const listener = vi.fn();

            const unsubscribe =
                subscribeAuth(listener);

            try {
                expect(() => {
                    setAuthenticated(
                        createOtherUser(),
                        "invalid token with spaces",
                    );
                }).toThrow(
                    "Invalid access token.",
                );

                expect(getAuthState())
                    .toBe(previousState);

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);

                expect(getAuthGeneration())
                    .toBe(previousGeneration);

                expect(listener)
                    .not.toHaveBeenCalled();
            } finally {
                unsubscribe();
            }
        });
    });

    describe("valid authentication boundaries", () => {
        it.each([
            1,
            2147483647,
        ])(
            "accepts user ID boundary %s and maximum string lengths",
            (id) => {
                const user = createUser({
                    id,
                    email:
                        "a".repeat(238) +
                        "@example.invalid",
                    nickname: "a".repeat(30),
                });

                expect(user.email.length)
                    .toBe(254);

                expect(user.nickname.length)
                    .toBe(30);

                setAuthenticated(
                    user,
                    TEST_ACCESS_TOKEN,
                );

                expect(getAuthState()).toEqual({
                    status: "authenticated",
                    user,
                });

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);
            },
        );
    });
});