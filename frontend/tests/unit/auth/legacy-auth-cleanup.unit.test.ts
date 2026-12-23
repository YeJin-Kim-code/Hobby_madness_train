import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    cleanupLegacyAuthData,
    removeLegacyAuthData,
} from "../../../src/auth/legacyAuthCleanup";

import {
    getAccessToken,
    setAccessToken,
    clearAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    createUser,
    TEST_ACCESS_TOKEN,
} from "../../fixtures/user";

describe("Legacy authentication storage cleanup", () => {
    describe("storage cleanup function", () => {
        it("removes only the two registered legacy authentication keys", () => {
            const removeItem = vi.fn(
                (_key: string) => {
                    void _key;
                },
            );

            expect(
                removeLegacyAuthData({ removeItem }),
            ).toBe(true);

            expect(removeItem.mock.calls).toEqual([
                ["token"],
                ["user"],
            ]);
        });

        it("continues cleaning the user key after token removal fails", () => {
            const removeItem = vi.fn(
                (key: string) => {
                    if (key === "token") {
                        throw new Error(
                            "Synthetic token cleanup failure",
                        );
                    }
                },
            );

            expect(
                removeLegacyAuthData({ removeItem }),
            ).toBe(false);

            expect(removeItem.mock.calls).toEqual([
                ["token"],
                ["user"],
            ]);
        });

        it("reports failure when user removal fails after token removal", () => {
            const removeItem = vi.fn(
                (key: string) => {
                    if (key === "user") {
                        throw new Error(
                            "Synthetic user cleanup failure",
                        );
                    }
                },
            );

            expect(
                removeLegacyAuthData({ removeItem }),
            ).toBe(false);

            expect(removeItem.mock.calls).toEqual([
                ["token"],
                ["user"],
            ]);
        });

        it("contains errors when both legacy key removals fail", () => {
            const removeItem = vi.fn(
                (_key: string) => {
                    void _key;
                    throw new Error(
                        "Synthetic storage unavailable",
                    );
                },
            );

            expect(
                removeLegacyAuthData({ removeItem }),
            ).toBe(false);

            expect(removeItem.mock.calls).toEqual([
                ["token"],
                ["user"],
            ]);
        });

        it("supports repeated cleanup without accumulating storage state", () => {
            const values = new Map<string, string>([
                ["token", "synthetic-legacy-token"],
                ["user", "synthetic-legacy-user"],
                ["theme", "dark"],
            ]);

            const removeItem = vi.fn(
                (key: string) => {
                    values.delete(key);
                },
            );

            const storage = { removeItem };

            expect(removeLegacyAuthData(storage))
                .toBe(true);

            expect(removeLegacyAuthData(storage))
                .toBe(true);

            expect(removeItem.mock.calls).toEqual([
                ["token"],
                ["user"],
                ["token"],
                ["user"],
            ]);

            expect([...values.entries()]).toEqual([
                ["theme", "dark"],
            ]);
        });
    });

    describe("actual browser storage environment", () => {
        it("removes legacy token and user values from localStorage", () => {
            window.localStorage.setItem(
                "token",
                "synthetic-legacy-token",
            );

            window.localStorage.setItem(
                "user",
                JSON.stringify(createUser()),
            );

            expect(cleanupLegacyAuthData())
                .toBe(true);

            expect(
                window.localStorage.getItem("token"),
            ).toBeNull();

            expect(
                window.localStorage.getItem("user"),
            ).toBeNull();

            expect(window.localStorage.length)
                .toBe(0);
        });

        it("succeeds when legacy data does not exist and when cleanup is repeated", () => {
            expect(window.localStorage.length)
                .toBe(0);

            expect(cleanupLegacyAuthData())
                .toBe(true);

            expect(cleanupLegacyAuthData())
                .toBe(true);

            expect(window.localStorage.length)
                .toBe(0);
        });

        it("preserves unrelated localStorage keys and their original values", () => {
            const unrelatedEntries = [
                ["theme", "dark"],
                ["language", "ko"],
                ["preferences", '{"compact":true}'],
                ["accessToken", "unrelated-test-value"],
                ["refreshToken", "unrelated-test-value"],
            ] as const;

            window.localStorage.setItem(
                "token",
                "synthetic-legacy-token",
            );

            window.localStorage.setItem(
                "user",
                "synthetic-legacy-user",
            );

            for (
                const [key, value] of unrelatedEntries
            ) {
                window.localStorage.setItem(
                    key,
                    value,
                );
            }

            expect(cleanupLegacyAuthData())
                .toBe(true);

            expect(
                window.localStorage.getItem("token"),
            ).toBeNull();

            expect(
                window.localStorage.getItem("user"),
            ).toBeNull();

            expect(window.localStorage.length)
                .toBe(unrelatedEntries.length);

            for (
                const [key, value] of unrelatedEntries
            ) {
                expect(
                    window.localStorage.getItem(key),
                ).toBe(value);
            }
        });

        it("does not modify sessionStorage", () => {
            window.localStorage.setItem(
                "token",
                "synthetic-local-token",
            );

            window.sessionStorage.setItem(
                "token",
                "synthetic-session-token",
            );

            window.sessionStorage.setItem(
                "user",
                "synthetic-session-user",
            );

            expect(cleanupLegacyAuthData())
                .toBe(true);

            expect(
                window.localStorage.getItem("token"),
            ).toBeNull();

            expect(
                window.sessionStorage.getItem("token"),
            ).toBe("synthetic-session-token");

            expect(
                window.sessionStorage.getItem("user"),
            ).toBe("synthetic-session-user");

            expect(window.sessionStorage.length)
                .toBe(2);
        });

        it("does not read rewrite or globally clear browser storage", () => {
            window.localStorage.setItem(
                "token",
                "synthetic-legacy-token",
            );

            window.localStorage.setItem(
                "user",
                "synthetic-legacy-user",
            );

            const readSpy = vi.spyOn(
                Storage.prototype,
                "getItem",
            );

            const writeSpy = vi.spyOn(
                Storage.prototype,
                "setItem",
            );

            const clearSpy = vi.spyOn(
                Storage.prototype,
                "clear",
            );

            const removeSpy = vi.spyOn(
                Storage.prototype,
                "removeItem",
            );

            try {
                expect(cleanupLegacyAuthData())
                    .toBe(true);

                expect(readSpy)
                    .not.toHaveBeenCalled();

                expect(writeSpy)
                    .not.toHaveBeenCalled();

                expect(clearSpy)
                    .not.toHaveBeenCalled();

                expect(removeSpy.mock.calls).toEqual([
                    ["token"],
                    ["user"],
                ]);
            } finally {
                readSpy.mockRestore();
                writeSpy.mockRestore();
                clearSpy.mockRestore();
                removeSpy.mockRestore();
            }
        });

        it("does not throw when browser localStorage access is denied", () => {
            const storageGetter = vi.spyOn(
                window,
                "localStorage",
                "get",
            ).mockImplementation(() => {
                throw new DOMException(
                    "Storage access denied",
                    "SecurityError",
                );
            });

            try {
                expect(cleanupLegacyAuthData())
                    .toBe(false);
            } finally {
                storageGetter.mockRestore();
            }
        });

        it("continues cleaning remaining keys when a real storage removal fails", () => {
            window.localStorage.setItem(
                "token",
                "synthetic-legacy-token",
            );

            window.localStorage.setItem(
                "user",
                "synthetic-legacy-user",
            );

            const originalRemove =
                Storage.prototype.removeItem;

            const removeSpy = vi.spyOn(
                Storage.prototype,
                "removeItem",
            ).mockImplementation(
                function (
                    this: Storage,
                    key: string,
                ) {
                    if (key === "token") {
                        throw new DOMException(
                            "Synthetic removal denied",
                            "SecurityError",
                        );
                    }

                    return originalRemove.call(
                        this,
                        key,
                    );
                },
            );

            try {
                expect(cleanupLegacyAuthData())
                    .toBe(false);

                expect(removeSpy.mock.calls).toEqual([
                    ["token"],
                    ["user"],
                ]);
            } finally {
                removeSpy.mockRestore();
            }

            expect(
                window.localStorage.getItem("token"),
            ).toBe("synthetic-legacy-token");

            expect(
                window.localStorage.getItem("user"),
            ).toBeNull();

            expect(cleanupLegacyAuthData())
                .toBe(true);

            expect(
                window.localStorage.getItem("token"),
            ).toBeNull();
        });

        it("does not clear or replace the active in-memory access token", () => {
            window.localStorage.setItem(
                "token",
                "synthetic-legacy-token",
            );

            window.localStorage.setItem(
                "user",
                "synthetic-legacy-user",
            );

            setAccessToken(TEST_ACCESS_TOKEN);

            try {
                expect(cleanupLegacyAuthData())
                    .toBe(true);

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);

                expect(
                    window.localStorage.getItem("token"),
                ).toBeNull();

                expect(
                    window.localStorage.getItem("user"),
                ).toBeNull();
            } finally {
                clearAccessToken();
            }
        });
    });
});