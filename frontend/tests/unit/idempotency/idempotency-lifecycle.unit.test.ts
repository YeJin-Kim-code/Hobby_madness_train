import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    act,
    renderHook,
} from "@testing-library/react";

import {
    AxiosError,
    AxiosHeaders,
    CanceledError,
} from "axios";

import {
    createIdempotencyKey,
    isValidIdempotencyKey,
} from "../../../src/utils/idempotencyKey";

import {
    IdempotencyOperationManager,
} from "../../../src/utils/idempotencyOperation";

import {
    MutationSubmission,
    MAX_MUTATION_RETRY_AGE_MS,
} from "../../../src/utils/mutationSubmission";

import type {
    MutationPayload,
} from "../../../src/utils/mutationSubmission";

import {
    withIdempotencyKey,
    assertIdempotencyHeader,
} from "../../../src/api/idempotencyConfig";

import {
    classifyMutationFailure,
    isDefinitiveMutationRejection,
} from "../../../src/utils/idempotencyRetry";

import {
    useIdempotentMutation,
} from "../../../src/hooks/useIdempotentMutation";

import {
    initializeTestAuth,
} from "../../helpers/render-with-providers";

import {
    createAuthenticatedSession,
} from "../../fixtures/user";

const VALID_KEY =
    "12345678-1234-4123-8123-123456789abc";

const OTHER_KEY =
    "87654321-4321-4321-8321-cba987654321";

const SCOPE = "POST_CREATE";

const PAYLOAD: MutationPayload = {
    hobbyId: 201,
    title: "Synthetic title",
    content: "Synthetic content",
};

const CHANGED_PAYLOAD: MutationPayload = {
    hobbyId: 201,
    title: "Changed title",
    content: "Synthetic content",
};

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

function createHttpError(
    status: number,
    code: string,
) {
    return new AxiosError(
        "Synthetic HTTP error",
        status >= 500
            ? "ERR_BAD_RESPONSE"
            : "ERR_BAD_REQUEST",
        undefined,
        undefined,
        {
            status,
            statusText: "Synthetic error",
            headers: new AxiosHeaders(),
            config: {
                headers:
                    new AxiosHeaders(),
            },
            data: {
                success: false,
                code,
                message:
                    "Synthetic error",
            },
        },
    );
}

function createNetworkError() {
    return new AxiosError(
        "Synthetic network failure",
        "ERR_NETWORK",
    );
}

function successfulRequest() {
    return vi.fn(
        async (
            key: string,
            snapshot: MutationPayload,
        ) => ({
            key,
            snapshot,
        }),
    );
}

function failedRequest(
    error: unknown,
) {
    return vi.fn(
        async (
            key: string,
            snapshot: MutationPayload,
        ) => {
            expect(
                isValidIdempotencyKey(key),
            ).toBe(true);

            expect(
                snapshot,
            ).toBeDefined();

            throw error;
        },
    );
}

describe("Idempotency key validation", () => {
    it(
        "generates 128 unique valid lowercase UUID v4 keys",
        () => {
            const keys = Array.from(
                { length: 128 },
                () => createIdempotencyKey(),
            );

            expect(
                new Set(keys).size,
            ).toBe(128);

            for (const key of keys) {
                expect(
                    isValidIdempotencyKey(
                        key,
                    ),
                ).toBe(true);

                expect(
                    key,
                ).toMatch(
                    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
                );

                expect(
                    key,
                ).toBe(
                    key.toLowerCase(),
                );
            }
        },
    );

    const invalidKeys: Array<{
        name: string;
        value: unknown;
    }> = [
        {
            name: "undefined",
            value: undefined,
        },
        {
            name: "null",
            value: null,
        },
        {
            name: "number",
            value: 123,
        },
        {
            name: "empty string",
            value: "",
        },
        {
            name: "uppercase UUID",
            value:
                VALID_KEY.toUpperCase(),
        },
        {
            name: "UUID version 1",
            value:
                "12345678-1234-1123-8123-123456789abc",
        },
        {
            name: "invalid variant",
            value:
                "12345678-1234-4123-7123-123456789abc",
        },
        {
            name: "leading whitespace",
            value: ` ${VALID_KEY}`,
        },
        {
            name: "trailing newline",
            value: `${VALID_KEY}\n`,
        },
        {
            name: "oversized string",
            value:
                "a".repeat(4096),
        },
    ];

    it.each(invalidKeys)(
        "rejects $name",
        ({ value }) => {
            expect(
                isValidIdempotencyKey(
                    value,
                ),
            ).toBe(false);
        },
    );
});

describe("Idempotency operation manager", () => {
    it(
        "reuses the immutable operation for the same identity",
        () => {
            const manager =
                new IdempotencyOperationManager();

            expect(
                manager.getCurrent(),
            ).toBeNull();

            const first =
                manager.begin("operation-a");

            const repeated =
                manager.begin("operation-a");

            expect(repeated).toBe(first);

            expect(
                manager.retry(first.key),
            ).toBe(first);

            expect(
                manager.matchesIdentity(
                    "operation-a",
                ),
            ).toBe(true);

            expect(
                Object.isFrozen(first),
            ).toBe(true);

            expect(
                isValidIdempotencyKey(
                    first.key,
                ),
            ).toBe(true);
        },
    );

    it(
        "rejects a different identity while an operation remains active",
        () => {
            const manager =
                new IdempotencyOperationManager();

            const first =
                manager.begin("operation-a");

            expect(
                () => manager.begin(
                    "operation-b",
                ),
            ).toThrow(
                "A different operation is already active.",
            );

            expect(
                manager.getCurrent(),
            ).toBe(first);

            expect(
                manager.matchesIdentity(
                    "operation-b",
                ),
            ).toBe(false);
        },
    );

    it(
        "requires the current key for explicit operation replacement",
        () => {
            const manager =
                new IdempotencyOperationManager();

            const first =
                manager.begin("operation-a");

            expect(
                () => manager.startNew(
                    "operation-b",
                ),
            ).toThrow();

            expect(
                () => manager.startNew(
                    "operation-b",
                    OTHER_KEY,
                ),
            ).toThrow();

            const replacement =
                manager.startNew(
                    "operation-b",
                    first.key,
                );

            expect(
                replacement.key,
            ).not.toBe(first.key);

            expect(
                manager.getCurrent(),
            ).toBe(replacement);

            expect(
                manager.complete(first.key),
            ).toBe(false);

            expect(
                manager.cancel(first.key),
            ).toBe(false);

            expect(
                () => manager.retry(
                    first.key,
                ),
            ).toThrow();

            expect(
                manager.getCurrent(),
            ).toBe(replacement);
        },
    );

    it(
        "clears only the matching operation and generates a new key",
        () => {
            const manager =
                new IdempotencyOperationManager();

            const first =
                manager.begin("operation-a");

            expect(
                manager.complete(OTHER_KEY),
            ).toBe(false);

            expect(
                manager.getCurrent(),
            ).toBe(first);

            expect(
                manager.complete(first.key),
            ).toBe(true);

            expect(
                manager.getCurrent(),
            ).toBeNull();

            expect(
                () => manager.startNew(
                    "operation-b",
                    first.key,
                ),
            ).toThrow();

            const second =
                manager.begin("operation-a");

            expect(
                second.key,
            ).not.toBe(first.key);

            expect(
                manager.cancel(second.key),
            ).toBe(true);

            expect(
                manager.getCurrent(),
            ).toBeNull();
        },
    );
});

describe("Idempotency HTTP header policy", () => {
    it(
        "preserves existing headers while adding a valid idempotency key",
        () => {
            const original = {
                headers: {
                    Authorization:
                        "Bearer synthetic-token",
                    "X-Test-Header":
                        "preserved",
                },
                timeout: 1000,
            };

            const config =
                withIdempotencyKey(
                    VALID_KEY,
                    original,
                );

            const headers =
                config.headers as AxiosHeaders;

            expect(
                headers.get(
                    "Idempotency-Key",
                ),
            ).toBe(VALID_KEY);

            expect(
                headers.get(
                    "Authorization",
                ),
            ).toBe(
                original.headers.Authorization,
            );

            expect(
                headers.get(
                    "X-Test-Header",
                ),
            ).toBe("preserved");

            expect(
                config.timeout,
            ).toBe(1000);

            expect(
                original.headers,
            ).not.toHaveProperty(
                "Idempotency-Key",
            );
        },
    );

    it(
        "rejects an invalid key and accepts the same existing key",
        () => {
            expect(
                () => withIdempotencyKey(
                    "invalid",
                ),
            ).toThrow(
                "Invalid idempotency key.",
            );

            const config =
                withIdempotencyKey(
                    VALID_KEY,
                    {
                        headers: {
                            "idempotency-key":
                                VALID_KEY,
                        },
                    },
                );

            expect(
                (
                    config.headers as AxiosHeaders
                ).get(
                    "Idempotency-Key",
                ),
            ).toBe(VALID_KEY);
        },
    );

    it(
        "blocks conflicting and malformed headers without requiring a key for unrelated requests",
        () => {
            expect(
                () => withIdempotencyKey(
                    VALID_KEY,
                    {
                        headers: {
                            "Idempotency-Key":
                                OTHER_KEY,
                        },
                    },
                ),
            ).toThrow(
                "Conflicting idempotency key.",
            );

            expect(
                () => assertIdempotencyHeader(
                    new AxiosHeaders({
                        "Idempotency-Key":
                            "invalid",
                    }),
                ),
            ).toThrow();

            expect(
                () => assertIdempotencyHeader(
                    new AxiosHeaders({
                        "Idempotency-Key":
                            VALID_KEY,
                    }),
                ),
            ).not.toThrow();

            expect(
                () => assertIdempotencyHeader(
                    new AxiosHeaders(),
                ),
            ).not.toThrow();
        },
    );
});

describe("Ambiguous mutation retry policy", () => {
    const failureCases = [
        {
            name: "network failure",
            kind: "NETWORK",
            error: createNetworkError(),
        },
        {
            name: "timeout",
            kind: "TIMEOUT",
            error: new AxiosError(
                "Synthetic timeout",
                "ECONNABORTED",
            ),
        },
        {
            name: "cancelled request",
            kind: "CANCELLED",
            error: new CanceledError(
                "Synthetic cancellation",
            ),
        },
        {
            name: "server failure",
            kind: "SERVER_ERROR",
            error: createHttpError(
                500,
                "INTERNAL_SERVER_ERROR",
            ),
        },
        {
            name: "in-progress operation",
            kind: "IN_PROGRESS",
            error: createHttpError(
                409,
                "IDEMPOTENCY_IN_PROGRESS",
            ),
        },
        {
            name: "ownership lost",
            kind: "OWNERSHIP_LOST",
            error: createHttpError(
                409,
                "IDEMPOTENCY_OWNERSHIP_LOST",
            ),
        },
        {
            name: "payload mismatch",
            kind: "PAYLOAD_MISMATCH",
            error: createHttpError(
                409,
                "IDEMPOTENCY_PAYLOAD_MISMATCH",
            ),
        },
    ];

    it.each(failureCases)(
        "retains the original key after $name and clears it after successful retry",
        async ({
            error,
            kind,
        }) => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const fail =
                failedRequest(error);

            const success =
                successfulRequest();

            expect(
                classifyMutationFailure(
                    error,
                ),
            ).toBe(kind);

            expect(
                isDefinitiveMutationRejection(
                    error,
                ),
            ).toBe(false);

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    fail,
                ),
            ).rejects.toBe(error);

            expect(
                submission.isSubmitting(),
            ).toBe(false);

            expect(
                submission.hasPendingOperation(),
            ).toBe(true);

            expect(fail).toHaveBeenCalledTimes(1);

            const firstKey =
                fail.mock.calls[0]?.[0];

            expect(
                isValidIdempotencyKey(
                    firstKey,
                ),
            ).toBe(true);

            const result =
                await submission.submit(
                    SCOPE,
                    PAYLOAD,
                    success,
                );

            expect(
                result.key,
            ).toBe(firstKey);

            expect(
                result.snapshot,
            ).toEqual(PAYLOAD);

            expect(
                success,
            ).toHaveBeenCalledTimes(1);

            expect(
                submission.hasPendingOperation(),
            ).toBe(false);

            expect(
                submission.isSubmitting(),
            ).toBe(false);
        },
    );
});

describe("Definitive mutation rejection policy", () => {
    const rejectionCases = [
        {
            status: 400,
            code: "VALIDATION_ERROR",
        },
        {
            status: 400,
            code: "INVALID_ID",
        },
        {
            status: 400,
            code: "IDEMPOTENCY_KEY_REQUIRED",
        },
        {
            status: 400,
            code: "IDEMPOTENCY_KEY_INVALID",
        },
        {
            status: 413,
            code: "PAYLOAD_TOO_LARGE",
        },
    ];

    it.each(rejectionCases)(
        "regenerates the next key after initial $code rejection",
        async ({
            status,
            code,
        }) => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const error =
                createHttpError(
                    status,
                    code,
                );

            const fail =
                failedRequest(error);

            expect(
                isDefinitiveMutationRejection(
                    error,
                ),
            ).toBe(true);

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    fail,
                ),
            ).rejects.toBe(error);

            expect(
                submission.hasPendingOperation(),
            ).toBe(false);

            const firstKey =
                fail.mock.calls[0]?.[0];

            const success =
                successfulRequest();

            const result =
                await submission.submit(
                    SCOPE,
                    CHANGED_PAYLOAD,
                    success,
                );

            expect(
                result.key,
            ).not.toBe(firstKey);

            expect(
                isValidIdempotencyKey(
                    result.key,
                ),
            ).toBe(true);

            expect(
                result.snapshot,
            ).toEqual(
                CHANGED_PAYLOAD,
            );

            expect(
                submission.hasPendingOperation(),
            ).toBe(false);
        },
    );
});

describe("MutationSubmission lifecycle", () => {
    it(
        "generates a fresh key for each completed operation",
        async () => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const request =
                successfulRequest();

            const first =
                await submission.submit(
                    SCOPE,
                    PAYLOAD,
                    request,
                );

            const second =
                await submission.submit(
                    SCOPE,
                    PAYLOAD,
                    request,
                );

            expect(
                second.key,
            ).not.toBe(first.key);

            expect(
                request,
            ).toHaveBeenCalledTimes(2);

            expect(
                submission.hasPendingOperation(),
            ).toBe(false);
        },
    );

    it(
        "blocks changed payloads and scopes while allowing canonical replay",
        async () => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const error =
                createNetworkError();

            const fail =
                failedRequest(error);

            const success =
                successfulRequest();

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    fail,
                ),
            ).rejects.toBe(error);

            await expect(
                submission.submit(
                    SCOPE,
                    CHANGED_PAYLOAD,
                    success,
                ),
            ).rejects.toMatchObject({
                code:
                    "PENDING_OPERATION",
            });

            await expect(
                submission.submit(
                    "POST_UPDATE",
                    PAYLOAD,
                    success,
                ),
            ).rejects.toMatchObject({
                code:
                    "PENDING_OPERATION",
            });

            expect(
                success,
            ).not.toHaveBeenCalled();

            const result =
                await submission.submit(
                    SCOPE,
                    {
                        content:
                            "Synthetic content",
                        title:
                            "Synthetic title",
                        hobbyId: 201,
                    },
                    success,
                );

            expect(
                result.key,
            ).toBe(
                fail.mock.calls[0]?.[0],
            );

            expect(
                result.snapshot,
            ).toEqual(PAYLOAD);
        },
    );

    it(
        "does not discard an existing ambiguous operation after a later validation rejection",
        async () => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const networkError =
                createNetworkError();

            const validationError =
                createHttpError(
                    400,
                    "VALIDATION_ERROR",
                );

            const first =
                failedRequest(
                    networkError,
                );

            const second =
                failedRequest(
                    validationError,
                );

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    first,
                ),
            ).rejects.toBe(
                networkError,
            );

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    second,
                ),
            ).rejects.toBe(
                validationError,
            );

            expect(
                second.mock.calls[0]?.[0],
            ).toBe(
                first.mock.calls[0]?.[0],
            );

            expect(
                submission.hasPendingOperation(),
            ).toBe(true);

            const result =
                await submission.submit(
                    SCOPE,
                    PAYLOAD,
                    successfulRequest(),
                );

            expect(
                result.key,
            ).toBe(
                first.mock.calls[0]?.[0],
            );
        },
    );

    it(
        "blocks parallel submission and prevents pending operation discard while running",
        async () => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const gate = createGate();

            const request = vi.fn(
                async (
                    key: string,
                    snapshot: MutationPayload,
                ) => {
                    await gate.promise;

                    return {
                        key,
                        snapshot,
                    };
                },
            );

            const pending =
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    request,
                );

            try {
                expect(
                    submission.isSubmitting(),
                ).toBe(true);

                expect(
                    submission.discardPending(),
                ).toBe(false);

                await expect(
                    submission.submit(
                        SCOPE,
                        PAYLOAD,
                        request,
                    ),
                ).rejects.toMatchObject({
                    code:
                        "SUBMISSION_IN_PROGRESS",
                });

                expect(
                    request,
                ).toHaveBeenCalledTimes(1);
            } finally {
                gate.release();
                await pending;
            }

            expect(
                submission.isSubmitting(),
            ).toBe(false);

            expect(
                submission.hasPendingOperation(),
            ).toBe(false);
        },
    );

    it(
        "blocks retry of an unresolved operation after authentication generation changes",
        async () => {
            let generation = 1;

            const submission =
                new MutationSubmission(
                    () => generation,
                );

            const error =
                createNetworkError();

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    failedRequest(error),
                ),
            ).rejects.toBe(error);

            generation += 1;

            const request =
                successfulRequest();

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    request,
                ),
            ).rejects.toMatchObject({
                code:
                    "AUTH_STATE_CHANGED",
            });

            expect(
                request,
            ).not.toHaveBeenCalled();

            expect(
                submission.hasPendingOperation(),
            ).toBe(true);
        },
    );

    it(
        "rejects an in-flight completion if authentication changes before the response",
        async () => {
            let generation = 1;

            const submission =
                new MutationSubmission(
                    () => generation,
                );

            const gate = createGate();

            const pending =
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    async () => {
                        await gate.promise;
                        return "completed";
                    },
                );

            const assertion =
                expect(
                    pending,
                ).rejects.toMatchObject({
                    code:
                        "AUTH_STATE_CHANGED",
                });

            generation += 1;

            gate.release();

            await assertion;

            expect(
                submission.isSubmitting(),
            ).toBe(false);

            expect(
                submission.hasPendingOperation(),
            ).toBe(true);
        },
    );

    it(
        "allows retry before the 55-minute boundary and rejects retry at expiration",
        async () => {
            expect(
                MAX_MUTATION_RETRY_AGE_MS,
            ).toBe(3300000);

            const startedAt =
                1800000000000;

            const clock =
                vi.spyOn(
                    Date,
                    "now",
                ).mockReturnValue(
                    startedAt,
                );

            const error =
                createNetworkError();

            try {
                const submission =
                    new MutationSubmission(
                        () => 1,
                    );

                const first =
                    failedRequest(error);

                await expect(
                    submission.submit(
                        SCOPE,
                        PAYLOAD,
                        first,
                    ),
                ).rejects.toBe(error);

                clock.mockReturnValue(
                    startedAt +
                    MAX_MUTATION_RETRY_AGE_MS -
                    1,
                );

                const retry =
                    failedRequest(error);

                await expect(
                    submission.submit(
                        SCOPE,
                        PAYLOAD,
                        retry,
                    ),
                ).rejects.toBe(error);

                expect(
                    retry.mock.calls[0]?.[0],
                ).toBe(
                    first.mock.calls[0]?.[0],
                );

                clock.mockReturnValue(
                    startedAt +
                    MAX_MUTATION_RETRY_AGE_MS,
                );

                const blocked =
                    successfulRequest();

                await expect(
                    submission.submit(
                        SCOPE,
                        PAYLOAD,
                        blocked,
                    ),
                ).rejects.toMatchObject({
                    code:
                        "RETRY_WINDOW_EXPIRED",
                });

                expect(
                    blocked,
                ).not.toHaveBeenCalled();

                expect(
                    submission.hasPendingOperation(),
                ).toBe(true);
            } finally {
                clock.mockRestore();
            }
        },
    );

    it(
        "creates a new key only after explicit pending operation discard",
        async () => {
            const submission =
                new MutationSubmission(
                    () => 1,
                );

            const error =
                createNetworkError();

            const first =
                failedRequest(error);

            await expect(
                submission.submit(
                    SCOPE,
                    PAYLOAD,
                    first,
                ),
            ).rejects.toBe(error);

            expect(
                submission.hasPendingOperation(),
            ).toBe(true);

            expect(
                submission.discardPending(),
            ).toBe(true);

            expect(
                submission.hasPendingOperation(),
            ).toBe(false);

            expect(
                submission.discardPending(),
            ).toBe(false);

            const result =
                await submission.submit(
                    SCOPE,
                    CHANGED_PAYLOAD,
                    successfulRequest(),
                );

            expect(
                result.key,
            ).not.toBe(
                first.mock.calls[0]?.[0],
            );
        },
    );
});

describe("useIdempotentMutation hook", () => {
    it(
        "reflects the actual submitting lifecycle in React state",
        async () => {
            initializeTestAuth(
                createAuthenticatedSession(),
            );

            const { result } =
                renderHook(
                    () => useIdempotentMutation(),
                );

            expect(
                result.current.isSubmitting,
            ).toBe(false);

            expect(
                result.current.hasPendingOperation,
            ).toBe(false);

            const gate = createGate();

            let pending:
                Promise<string> | undefined;

            const request = vi.fn(
                async (key: string) => {
                    await gate.promise;
                    return key;
                },
            );

            try {
                act(() => {
                    pending =
                        result.current.submit(
                            SCOPE,
                            PAYLOAD,
                            request,
                        );
                });

                expect(
                    result.current.isSubmitting,
                ).toBe(true);

                expect(
                    request,
                ).toHaveBeenCalledTimes(1);

                await act(async () => {
                    gate.release();

                    const key = await pending;

                    expect(
                        isValidIdempotencyKey(
                            key,
                        ),
                    ).toBe(true);
                });

                expect(
                    result.current.isSubmitting,
                ).toBe(false);

                expect(
                    result.current.hasPendingOperation,
                ).toBe(false);
            } finally {
                gate.release();

                if (pending) {
                    await act(async () => {
                        await pending;
                    });
                }
            }
        },
    );

    it(
        "exposes pending failures, preserves retry keys and supports explicit discard",
        async () => {
            initializeTestAuth(
                createAuthenticatedSession(),
            );

            const { result } =
                renderHook(
                    () => useIdempotentMutation(),
                );

            const error =
                createNetworkError();

            const first =
                failedRequest(error);

            await act(async () => {
                await expect(
                    result.current.submit(
                        SCOPE,
                        PAYLOAD,
                        first,
                    ),
                ).rejects.toBe(error);
            });

            expect(
                result.current.isSubmitting,
            ).toBe(false);

            expect(
                result.current.hasPendingOperation,
            ).toBe(true);

            const second =
                failedRequest(error);

            await act(async () => {
                await expect(
                    result.current.submit(
                        SCOPE,
                        PAYLOAD,
                        second,
                    ),
                ).rejects.toBe(error);
            });

            expect(
                second.mock.calls[0]?.[0],
            ).toBe(
                first.mock.calls[0]?.[0],
            );

            act(() => {
                expect(
                    result.current.discardPending(),
                ).toBe(true);
            });

            expect(
                result.current.hasPendingOperation,
            ).toBe(false);

            const success =
                successfulRequest();

            await act(async () => {
                const completed =
                    await result.current.submit(
                        SCOPE,
                        CHANGED_PAYLOAD,
                        success,
                    );

                expect(
                    completed.key,
                ).not.toBe(
                    first.mock.calls[0]?.[0],
                );
            });

            expect(
                result.current.isSubmitting,
            ).toBe(false);

            expect(
                result.current.hasPendingOperation,
            ).toBe(false);
        },
    );
});