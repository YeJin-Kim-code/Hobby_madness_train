import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    http,
} from "msw";

import api from "../../../src/api/client";

import {
    getAccessToken,
    setAccessToken,
    clearAccessToken,
} from "../../../src/auth/accessTokenStore";

import {
    TEST_ACCESS_TOKEN,
    TEST_REFRESHED_ACCESS_TOKEN,
} from "../../fixtures/user";

import {
    apiUrl,
} from "../../fixtures/api";

import {
    mockServer,
} from "../../mocks/server";

import {
    mockSuccess,
} from "../../mocks/responses";

const initialModuleToken = getAccessToken();

describe("Access token memory storage policy", () => {
    beforeEach(() => {
        clearAccessToken();
    });

    afterEach(() => {
        clearAccessToken();
    });

    describe("memory storage lifecycle", () => {
        it("starts without a stored access token", () => {
            expect(initialModuleToken)
                .toBeNull();

            expect(getAccessToken())
                .toBeNull();
        });

        it("stores and retrieves the current token in memory", () => {
            setAccessToken(TEST_ACCESS_TOKEN);

            expect(getAccessToken())
                .toBe(TEST_ACCESS_TOKEN);
        });

        it("replaces the previous token when a new token is stored", () => {
            setAccessToken(TEST_ACCESS_TOKEN);

            setAccessToken(
                TEST_REFRESHED_ACCESS_TOKEN,
            );

            expect(getAccessToken())
                .toBe(TEST_REFRESHED_ACCESS_TOKEN);

            expect(getAccessToken())
                .not.toBe(TEST_ACCESS_TOKEN);
        });

        it("clears the token and supports repeated clear operations", () => {
            setAccessToken(TEST_ACCESS_TOKEN);

            clearAccessToken();

            expect(getAccessToken())
                .toBeNull();

            clearAccessToken();

            expect(getAccessToken())
                .toBeNull();

            setAccessToken(
                TEST_REFRESHED_ACCESS_TOKEN,
            );

            expect(getAccessToken())
                .toBe(TEST_REFRESHED_ACCESS_TOKEN);
        });

        it("does not write access tokens to localStorage or sessionStorage", () => {
            window.localStorage.setItem(
                "unrelated-local",
                "keep-local",
            );

            window.sessionStorage.setItem(
                "unrelated-session",
                "keep-session",
            );

            const storageWrite = vi.spyOn(
                Storage.prototype,
                "setItem",
            );

            try {
                setAccessToken(TEST_ACCESS_TOKEN);

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);

                setAccessToken(
                    TEST_REFRESHED_ACCESS_TOKEN,
                );

                clearAccessToken();

                expect(storageWrite)
                    .not.toHaveBeenCalled();
            } finally {
                storageWrite.mockRestore();
            }

            expect(window.localStorage.length)
                .toBe(1);

            expect(window.sessionStorage.length)
                .toBe(1);

            expect(
                window.localStorage.getItem(
                    "unrelated-local",
                ),
            ).toBe("keep-local");

            expect(
                window.sessionStorage.getItem(
                    "unrelated-session",
                ),
            ).toBe("keep-session");
        });

        it("does not read or modify legacy tokens stored in browser storage", () => {
            window.localStorage.setItem(
                "token",
                "legacy-local-token",
            );

            window.sessionStorage.setItem(
                "accessToken",
                "legacy-session-token",
            );

            const readSpy = vi.spyOn(
                Storage.prototype,
                "getItem",
            );

            const removeSpy = vi.spyOn(
                Storage.prototype,
                "removeItem",
            );

            try {
                expect(getAccessToken())
                    .toBeNull();

                setAccessToken(TEST_ACCESS_TOKEN);

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);

                clearAccessToken();

                expect(getAccessToken())
                    .toBeNull();

                expect(readSpy)
                    .not.toHaveBeenCalled();

                expect(removeSpy)
                    .not.toHaveBeenCalled();
            } finally {
                readSpy.mockRestore();
                removeSpy.mockRestore();
            }

            expect(
                window.localStorage.getItem("token"),
            ).toBe("legacy-local-token");

            expect(
                window.sessionStorage.getItem(
                    "accessToken",
                ),
            ).toBe("legacy-session-token");
        });

        it("does not create or modify document cookies when storing access tokens", () => {
            document.cookie =
                "st821-unrelated-cookie=keep-value; path=/";

            try {
                const beforeCookie =
                    document.cookie;

                setAccessToken(TEST_ACCESS_TOKEN);

                expect(document.cookie)
                    .toBe(beforeCookie);

                setAccessToken(
                    TEST_REFRESHED_ACCESS_TOKEN,
                );

                expect(document.cookie)
                    .toBe(beforeCookie);

                clearAccessToken();

                expect(document.cookie)
                    .toBe(beforeCookie);

                expect(document.cookie)
                    .not.toContain(TEST_ACCESS_TOKEN);

                expect(document.cookie)
                    .not.toContain(
                        TEST_REFRESHED_ACCESS_TOKEN,
                    );
            } finally {
                document.cookie =
                    "st821-unrelated-cookie=; Max-Age=0; path=/";
            }
        });

        it("uses only the current in-memory token for actual Axios authorization headers", async () => {
            const path = "/__st821/token-policy";

            const receivedHeaders: Array<
                string | null
            > = [];

            mockServer.use(
                http.get(
                    apiUrl(path),
                    ({ request }) => {
                        receivedHeaders.push(
                            request.headers.get(
                                "authorization",
                            ),
                        );

                        return mockSuccess({
                            accepted: true,
                        });
                    },
                ),
            );

            setAccessToken(TEST_ACCESS_TOKEN);

            await api.get(path);

            setAccessToken(
                TEST_REFRESHED_ACCESS_TOKEN,
            );

            await api.get(path);

            clearAccessToken();

            await api.get(path, {
                headers: {
                    Authorization:
                        "Bearer unwanted-override",
                },
            });

            expect(receivedHeaders).toEqual([
                `Bearer ${TEST_ACCESS_TOKEN}`,
                `Bearer ${TEST_REFRESHED_ACCESS_TOKEN}`,
                null,
            ]);
        });

        it("does not restore the previous token when the memory module is reloaded", async () => {
            window.localStorage.setItem(
                "token",
                "legacy-local-token",
            );

            window.sessionStorage.setItem(
                "accessToken",
                "legacy-session-token",
            );

            setAccessToken(TEST_ACCESS_TOKEN);

            expect(getAccessToken())
                .toBe(TEST_ACCESS_TOKEN);

            vi.resetModules();

            const reloadedStore = await import(
                "../../../src/auth/accessTokenStore"
            );

            expect(reloadedStore.getAccessToken())
                .toBeNull();

            expect(reloadedStore.getAccessToken())
                .not.toBe(TEST_ACCESS_TOKEN);

            expect(
                window.localStorage.getItem("token"),
            ).toBe("legacy-local-token");

            expect(
                window.sessionStorage.getItem(
                    "accessToken",
                ),
            ).toBe("legacy-session-token");

            reloadedStore.clearAccessToken();
        });
    });

    describe("valid token input boundaries", () => {
        const validTokens = [
            {
                label: "minimum nonempty token",
                token: "x",
            },
            {
                label: "ordinary token string",
                token: "synthetic.header.signature",
            },
            {
                label: "maximum 4096-character token",
                token: "a".repeat(4096),
            },
        ];

        it.each(validTokens)(
            "accepts $label",
            ({ token }) => {
                setAccessToken(token);

                expect(getAccessToken())
                    .toBe(token);
            },
        );
    });

    describe("invalid token rejection", () => {
        const invalidTokens: Array<{
            label: string;
            token: unknown;
        }> = [
            {
                label: "null",
                token: null,
            },
            {
                label: "undefined",
                token: undefined,
            },
            {
                label: "number",
                token: 123,
            },
            {
                label: "boolean",
                token: true,
            },
            {
                label: "object",
                token: {},
            },
            {
                label: "array",
                token: ["token"],
            },
            {
                label: "empty string",
                token: "",
            },
            {
                label: "whitespace-only",
                token: "   ",
            },
            {
                label: "embedded space",
                token: "invalid token",
            },
            {
                label: "leading space",
                token: " token",
            },
            {
                label: "trailing space",
                token: "token ",
            },
            {
                label: "tab character",
                token: "token\tvalue",
            },
            {
                label: "newline character",
                token: "token\nvalue",
            },
            {
                label: "carriage return character",
                token: "token\rvalue",
            },
            {
                label: "nonbreaking space",
                token: "token\u00a0value",
            },
            {
                label: "4097-character overflow",
                token: "a".repeat(4097),
            },
        ];

        it.each(invalidTokens)(
            "rejects $label and preserves the existing memory token",
            ({ token }) => {
                expect(getAccessToken())
                    .toBeNull();

                expect(() => {
                    setAccessToken(token as string);
                }).toThrow(
                    "Invalid access token.",
                );

                expect(getAccessToken())
                    .toBeNull();

                setAccessToken(TEST_ACCESS_TOKEN);

                expect(() => {
                    setAccessToken(token as string);
                }).toThrow(
                    "Invalid access token.",
                );

                expect(getAccessToken())
                    .toBe(TEST_ACCESS_TOKEN);

                expect(window.localStorage.length)
                    .toBe(0);

                expect(window.sessionStorage.length)
                    .toBe(0);
            },
        );
    });
});