import {
    describe,
    expect,
    it,
} from "vitest";

import {
    AxiosError,
    AxiosHeaders,
    CanceledError,
} from "axios";

import type {
    AxiosResponse,
    InternalAxiosRequestConfig,
} from "axios";

import {
    isValidRequestId,
    extractErrorRequestId,
    appendErrorRequestId,
} from "../../../src/api/requestErrorId";

import {
    getAiErrorMessage,
} from "../../../src/api/aiError";

import {
    getMutationErrorMessage,
} from "../../../src/api/mutationError";

import {
    AiResponseValidationError,
} from "../../../src/api/aiResponseValidator";

import {
    TEST_REQUEST_ID,
    createErrorResponse,
} from "../../fixtures/api";

const SECOND_REQUEST_ID =
    "87654321-4321-4321-a123-abcdef123456";

const REQUEST_ID_LABEL =
    "오류 추적 ID: ";

const RAW_INTERNAL_MESSAGE =
    "synthetic-internal-database-error";

interface ErrorOptions {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
    plainHeaders?: boolean;
    code?: string;
}

function createAxiosError(
    options: ErrorOptions = {},
): AxiosError<unknown> {
    const config: InternalAxiosRequestConfig = {
        headers: new AxiosHeaders(),
    };

    if (options.status === undefined) {
        return new AxiosError(
            RAW_INTERNAL_MESSAGE,
            options.code,
            config,
        );
    }

    const response: AxiosResponse<unknown> = {
        status: options.status,
        statusText: "Synthetic response",
        data: options.body ?? {},
        headers: options.plainHeaders
            ? options.headers ?? {}
            : new AxiosHeaders(options.headers ?? {}),
        config,
    };

    return new AxiosError(
        RAW_INTERNAL_MESSAGE,
        options.code,
        config,
        undefined,
        response,
    );
}

describe("API request ID parser", () => {
    describe("UUID v4 validation", () => {
        it.each([
            "12345678-1234-4123-8123-123456789abc",
            "12345678-1234-4123-9123-123456789abc",
            "12345678-1234-4123-a123-123456789abc",
            "12345678-1234-4123-b123-123456789abc",
        ])(
            "accepts canonical UUID v4 variant %s",
            (value) => {
                expect(isValidRequestId(value))
                    .toBe(true);
            },
        );

        const invalidValues: Array<{
            label: string;
            value: unknown;
        }> = [
            { label: "undefined", value: undefined },
            { label: "null", value: null },
            { label: "number", value: 123 },
            { label: "object", value: {} },
            { label: "array", value: [TEST_REQUEST_ID] },
            { label: "empty string", value: "" },
            { label: "too short", value: "abc" },
            {
                label: "too long",
                value: `${TEST_REQUEST_ID}a`,
            },
            {
                label: "uppercase",
                value: TEST_REQUEST_ID.toUpperCase(),
            },
            {
                label: "wrong UUID version",
                value: "12345678-1234-1123-8123-123456789abc",
            },
            {
                label: "wrong UUID variant",
                value: "12345678-1234-4123-7123-123456789abc",
            },
            {
                label: "leading whitespace",
                value: ` ${TEST_REQUEST_ID}`,
            },
            {
                label: "trailing whitespace",
                value: `${TEST_REQUEST_ID} `,
            },
            {
                label: "CRLF injection",
                value: `${TEST_REQUEST_ID}\r\n`,
            },
            {
                label: "invalid hexadecimal character",
                value: "g2345678-1234-4123-8123-123456789abc",
            },
        ];

        it.each(invalidValues)(
            "rejects $label",
            ({ value }) => {
                expect(isValidRequestId(value))
                    .toBe(false);
            },
        );
    });

    describe("request ID extraction", () => {
        it("prefers the valid response header over a different body ID", () => {
            const error = createAxiosError({
                status: 500,
                headers: {
                    "X-Request-ID": TEST_REQUEST_ID,
                },
                body: {
                    requestId: SECOND_REQUEST_ID,
                },
            });

            expect(extractErrorRequestId(error))
                .toBe(TEST_REQUEST_ID);
        });

        it("supports lowercase plain response headers", () => {
            const error = createAxiosError({
                status: 400,
                plainHeaders: true,
                headers: {
                    "x-request-id": TEST_REQUEST_ID,
                },
            });

            expect(extractErrorRequestId(error))
                .toBe(TEST_REQUEST_ID);
        });

        it("supports capitalized plain response headers", () => {
            const error = createAxiosError({
                status: 400,
                plainHeaders: true,
                headers: {
                    "X-Request-ID": TEST_REQUEST_ID,
                },
            });

            expect(extractErrorRequestId(error))
                .toBe(TEST_REQUEST_ID);
        });

        it("falls back to a valid body ID when the header is invalid", () => {
            const error = createAxiosError({
                status: 500,
                headers: {
                    "X-Request-ID": "invalid-id",
                },
                body: {
                    requestId: SECOND_REQUEST_ID,
                },
            });

            expect(extractErrorRequestId(error))
                .toBe(SECOND_REQUEST_ID);
        });

        it("falls back to the body ID when no header exists", () => {
            const error = createAxiosError({
                status: 400,
                body: {
                    requestId: TEST_REQUEST_ID,
                },
            });

            expect(extractErrorRequestId(error))
                .toBe(TEST_REQUEST_ID);
        });

        it("rejects invalid header and body IDs", () => {
            const error = createAxiosError({
                status: 500,
                headers: {
                    "X-Request-ID": "invalid-header",
                },
                body: {
                    requestId: "invalid-body",
                },
            });

            expect(extractErrorRequestId(error))
                .toBeUndefined();
        });

        it("rejects non-Axios errors", () => {
            expect(
                extractErrorRequestId(
                    new Error("Synthetic error"),
                ),
            ).toBeUndefined();
        });

        it("handles Axios network failures without a response", () => {
            expect(
                extractErrorRequestId(
                    createAxiosError({
                        code: "ERR_NETWORK",
                    }),
                ),
            ).toBeUndefined();
        });
    });

    describe("request ID message formatting", () => {
        it("appends a validated request ID", () => {
            const error = createAxiosError({
                status: 500,
                body: {
                    requestId: TEST_REQUEST_ID,
                },
            });

            expect(
                appendErrorRequestId("Request failed", error),
            ).toBe(
                `Request failed (${REQUEST_ID_LABEL}${TEST_REQUEST_ID})`,
            );
        });

        it("does not append the same request ID twice", () => {
            const error = createAxiosError({
                status: 500,
                body: {
                    requestId: TEST_REQUEST_ID,
                },
            });

            const first =
                appendErrorRequestId("Request failed", error);

            expect(
                appendErrorRequestId(first, error),
            ).toBe(first);
        });

        it("preserves the original message when no valid ID exists", () => {
            const error = createAxiosError({
                status: 500,
                body: {
                    requestId: "invalid",
                },
            });

            expect(
                appendErrorRequestId("Request failed", error),
            ).toBe("Request failed");
        });
    });
});

describe("AI API error message parser", () => {
    const codeCases = [
        [
            "AI_DISABLED",
            "현재 AI 기능이 비활성화되어 있습니다.",
        ],
        [
            "AI_UNAVAILABLE",
            "AI 서비스를 이용할 수 없습니다.",
        ],
        [
            "AI_TIMEOUT",
            "AI 응답 시간이 초과되었습니다.",
        ],
        [
            "AI_RATE_LIMIT_EXCEEDED",
            "AI 사용량 한도에 도달했습니다.",
        ],
        [
            "AI_REQUEST_IN_PROGRESS",
            "AI 요청을 처리 중입니다.",
        ],
        [
            "AI_SOURCE_CHANGED",
            "원본 기록이 변경되었습니다.",
        ],
        [
            "AI_RESPONSE_FORMAT_INVALID",
            "AI 응답 형식이 올바르지 않습니다.",
        ],
        [
            "AI_PROVIDER_ERROR",
            "AI 서비스 오류가 발생했습니다.",
        ],
        [
            "AI_CANCELLED",
            "AI 요청이 취소되었습니다.",
        ],
    ] as const;

    it.each(codeCases)(
        "maps API error code %s to a safe user message",
        (code, expected) => {
            const error = createAxiosError({
                status: 500,
                body: {
                    code,
                    message: RAW_INTERNAL_MESSAGE,
                },
            });

            expect(getAiErrorMessage(error))
                .toBe(expected);
        },
    );

    it("prioritizes the nested structured error code", () => {
        const error = createAxiosError({
            status: 500,
            body: {
                code: "AI_DISABLED",
                error: {
                    code: "AI_TIMEOUT",
                },
            },
        });

        expect(getAiErrorMessage(error))
            .toBe("AI 응답 시간이 초과되었습니다.");
    });

    it("rejects inherited object property names as error codes", () => {
        const error = createAxiosError({
            status: 429,
            body: {
                code: "toString",
            },
        });

        expect(getAiErrorMessage(error))
            .toBe("AI 사용량 한도에 도달했습니다.");
    });

    const statusCases = [
        [401, "로그인이 필요합니다."],
        [403, "AI 사용 권한이 없습니다."],
        [404, "분석할 취미 기록이 없습니다."],
        [429, "AI 사용량 한도에 도달했습니다."],
        [504, "AI 응답 시간이 초과되었습니다."],
    ] as const;

    it.each(statusCases)(
        "maps HTTP status %s when no known error code exists",
        (status, expected) => {
            const error = createAxiosError({
                status,
                body: {
                    code: "UNKNOWN_ERROR",
                },
            });

            expect(getAiErrorMessage(error))
                .toBe(expected);
        },
    );

    it.each([
        "ECONNABORTED",
        "ETIMEDOUT",
    ])(
        "handles Axios timeout code %s",
        (code) => {
            expect(
                getAiErrorMessage(
                    createAxiosError({ code }),
                ),
            ).toBe("AI 응답 시간이 초과되었습니다.");
        },
    );

    it("handles request cancellation", () => {
        expect(
            getAiErrorMessage(
                new CanceledError("Synthetic cancellation"),
            ),
        ).toBe("AI 요청이 취소되었습니다.");
    });

    it("handles network failure without a response", () => {
        expect(
            getAiErrorMessage(
                createAxiosError({
                    code: "ERR_NETWORK",
                }),
            ),
        ).toBe("네트워크 연결을 확인해 주세요.");
    });

    it("handles actual AI response validation errors", () => {
        expect(
            getAiErrorMessage(
                new AiResponseValidationError(),
            ),
        ).toBe("AI 응답 형식이 올바르지 않습니다.");
    });

    it("uses a safe fallback for unexpected local errors", () => {
        expect(
            getAiErrorMessage(
                new Error(RAW_INTERNAL_MESSAGE),
            ),
        ).toBe("AI 처리 중 오류가 발생했습니다.");
    });

    it("does not disclose raw server error details", () => {
        const error = createAxiosError({
            status: 500,
            body: {
                code: "UNKNOWN_INTERNAL_ERROR",
                message: RAW_INTERNAL_MESSAGE,
                stack: "synthetic stack",
            },
        });

        expect(getAiErrorMessage(error))
            .toBe("AI 처리 중 오류가 발생했습니다.");
    });

    it("preserves the user message and appends a valid request ID", () => {
        const error = createAxiosError({
            status: 429,
            body: createErrorResponse(
                "AI_RATE_LIMIT_EXCEEDED",
                RAW_INTERNAL_MESSAGE,
            ),
        });

        expect(getAiErrorMessage(error)).toBe(
            `AI 사용량 한도에 도달했습니다. (${REQUEST_ID_LABEL}${TEST_REQUEST_ID})`,
        );
    });
});

describe("Mutation API shared error formatting", () => {
    it("preserves the classified mutation message while adding a request ID", () => {
        const withoutId = createAxiosError({
            status: 409,
            body: {
                code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
            },
        });

        const withId = createAxiosError({
            status: 409,
            body: createErrorResponse(
                "IDEMPOTENCY_PAYLOAD_MISMATCH",
                RAW_INTERNAL_MESSAGE,
            ),
        });

        const baseMessage =
            getMutationErrorMessage(withoutId);

        expect(baseMessage.length).toBeGreaterThan(0);

        expect(getMutationErrorMessage(withId)).toBe(
            `${baseMessage} (${REQUEST_ID_LABEL}${TEST_REQUEST_ID})`,
        );
    });

    it("does not disclose raw internal mutation errors", () => {
        const error = createAxiosError({
            status: 500,
            body: {
                code: "INTERNAL_SERVER_ERROR",
                message: RAW_INTERNAL_MESSAGE,
                stack: "synthetic database stack",
            },
        });

        const result =
            getMutationErrorMessage(error);

        expect(result.length).toBeGreaterThan(0);

        expect(result).not.toContain(
            RAW_INTERNAL_MESSAGE,
        );

        expect(result).not.toContain(
            "synthetic database stack",
        );
    });

    it("does not append an invalid mutation request ID", () => {
        const error = createAxiosError({
            status: 403,
            body: {
                requestId: "invalid-request-id",
            },
        });

        const result =
            getMutationErrorMessage(error);

        expect(result.length).toBeGreaterThan(0);

        expect(result).not.toContain(
            REQUEST_ID_LABEL,
        );

        expect(result).not.toContain(
            "invalid-request-id",
        );
    });
});