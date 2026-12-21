import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import type {
    Request,
    Response,
} from "express";

import {
    REQUEST_ID_HEADER,
    generateRequestId,
    isValidRequestId,
    resolveRequestId,
} from "../../../src/utils/request-id.util";

import {
    requestIdMiddleware,
} from "../../../src/middlewares/request-id.middleware";

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const VALID_EXTERNAL_ID =
    "a1b2c3d4-e5f6-4a7b-8cde-0123456789ab";

function expectValidGeneratedId(
    value: unknown,
): void {
    expect(typeof value).toBe("string");

    expect(value).toMatch(UUID_V4_PATTERN);

    expect(isValidRequestId(value)).toBe(true);
}

describe("Request ID generation", () => {
    it("uses the standard request ID header name", () => {
        expect(REQUEST_ID_HEADER).toBe("X-Request-ID");
    });

    it("generates a lowercase UUID version four", () => {
        const requestId = generateRequestId();

        expectValidGeneratedId(requestId);

        expect(requestId).toHaveLength(36);

        expect(requestId)
            .toBe(requestId.toLowerCase());

        expect(requestId.charAt(14)).toBe("4");

        expect(["8", "9", "a", "b"])
            .toContain(requestId.charAt(19));
    });

    it("generates independent identifiers across 256 requests", () => {
        const ids = Array.from(
            { length: 256 },
            () => generateRequestId(),
        );

        expect(ids).toHaveLength(256);

        expect(new Set(ids).size).toBe(256);

        for (const id of ids) {
            expectValidGeneratedId(id);
        }
    });
});

describe("Request ID validation", () => {
    it.each(["8", "9", "a", "b"])(
        "accepts UUID v4 variant %s",
        variant => {
            const value =
                `a1b2c3d4-e5f6-4a7b-${variant}cde-0123456789ab`;

            expect(isValidRequestId(value)).toBe(true);
        },
    );

    const invalidCases: {
        name: string;
        value: unknown;
    }[] = [
        {
            name: "undefined",
            value: undefined,
        },
        {
            name: "null",
            value: null,
        },
        {
            name: "boolean",
            value: false,
        },
        {
            name: "number",
            value: 42,
        },
        {
            name: "object",
            value: {},
        },
        {
            name: "empty array",
            value: [],
        },
        {
            name: "array containing a valid UUID",
            value: [VALID_EXTERNAL_ID],
        },
        {
            name: "empty string",
            value: "",
        },
        {
            name: "whitespace",
            value: " ",
        },
        {
            name: "uppercase UUID",
            value: VALID_EXTERNAL_ID.toUpperCase(),
        },
        {
            name: "leading whitespace",
            value: ` ${VALID_EXTERNAL_ID}`,
        },
        {
            name: "trailing whitespace",
            value: `${VALID_EXTERNAL_ID} `,
        },
        {
            name: "missing hyphens",
            value: VALID_EXTERNAL_ID.replace(/-/g, ""),
        },
        {
            name: "UUID version one",
            value:
                "a1b2c3d4-e5f6-1a7b-8cde-0123456789ab",
        },
        {
            name: "UUID version five",
            value:
                "a1b2c3d4-e5f6-5a7b-8cde-0123456789ab",
        },
        {
            name: "invalid UUID variant seven",
            value:
                "a1b2c3d4-e5f6-4a7b-7cde-0123456789ab",
        },
        {
            name: "invalid UUID variant c",
            value:
                "a1b2c3d4-e5f6-4a7b-ccde-0123456789ab",
        },
        {
            name: "non-hexadecimal character",
            value:
                "z1b2c3d4-e5f6-4a7b-8cde-0123456789ab",
        },
        {
            name: "extra character",
            value: `${VALID_EXTERNAL_ID}a`,
        },
        {
            name: "short UUID",
            value: VALID_EXTERNAL_ID.slice(0, -1),
        },
        {
            name: "CRLF injection",
            value:
                `${VALID_EXTERNAL_ID}\r\nforged-log-entry`,
        },
        {
            name: "combined duplicate header",
            value:
                `${VALID_EXTERNAL_ID},${VALID_EXTERNAL_ID}`,
        },
        {
            name: "oversized input",
            value: "a".repeat(2048),
        },
    ];

    it.each(invalidCases)(
        "rejects $name",
        ({ value }) => {
            expect(isValidRequestId(value))
                .toBe(false);
        },
    );
});

describe("Untrusted external Request ID policy", () => {
    const resolutionCases: {
        name: string;
        external: unknown;
    }[] = [
        {
            name: "missing header",
            external: undefined,
        },
        {
            name: "valid external UUID",
            external: VALID_EXTERNAL_ID,
        },
        {
            name: "invalid external string",
            external: "external-untrusted-id",
        },
        {
            name: "uppercase UUID",
            external: VALID_EXTERNAL_ID.toUpperCase(),
        },
        {
            name: "multiple header values",
            external: [VALID_EXTERNAL_ID, "other-id"],
        },
        {
            name: "combined duplicate header",
            external:
                `${VALID_EXTERNAL_ID},${VALID_EXTERNAL_ID}`,
        },
        {
            name: "CRLF injection value",
            external: "forged-id\r\nfake-log",
        },
        {
            name: "oversized header",
            external: "x".repeat(8192),
        },
    ];

    it.each(resolutionCases)(
        "generates a new trusted UUID for $name",
        ({ external }) => {
            const resolved = resolveRequestId(external);

            expectValidGeneratedId(resolved);

            if (typeof external === "string") {
                expect(resolved).not.toBe(external);
            }

            if (Array.isArray(external)) {
                expect(external).not.toContain(resolved);
            }
        },
    );

    it("does not reuse the same external ID across repeated requests", () => {
        const ids = Array.from(
            { length: 32 },
            () => resolveRequestId(VALID_EXTERNAL_ID),
        );

        expect(new Set(ids).size).toBe(32);

        expect(ids).not.toContain(VALID_EXTERNAL_ID);

        for (const id of ids) {
            expectValidGeneratedId(id);
        }
    });
});

describe("Request ID middleware generation", () => {
    const middlewareCases: {
        name: string;
        header: string | string[] | undefined;
    }[] = [
        {
            name: "no external request ID",
            header: undefined,
        },
        {
            name: "valid external UUID",
            header: VALID_EXTERNAL_ID,
        },
        {
            name: "malformed external ID",
            header: "untrusted-request-id",
        },
        {
            name: "multiple request ID headers",
            header: [
                VALID_EXTERNAL_ID,
                "another-untrusted-id",
            ],
        },
        {
            name: "combined duplicate header values",
            header:
                `${VALID_EXTERNAL_ID},${VALID_EXTERNAL_ID}`,
        },
    ];

    it.each(middlewareCases)(
        "assigns a fresh server-generated ID for $name",
        ({ header }) => {
            const headers: Record<
                string,
                string | string[]
            > = {};

            if (header !== undefined) {
                headers["x-request-id"] = header;
            }

            const req = {
                headers,
            } as unknown as Request;

            const setHeader = vi.fn();

            const res = {
                setHeader,
            } as unknown as Response;

            const next = vi.fn(() => {
                expectValidGeneratedId(req.requestId);

                expect(req.logger).toBeDefined();

                expect(req.logger?.bindings())
                    .toMatchObject({
                        requestId: req.requestId,
                    });
            });

            requestIdMiddleware(
                req,
                res,
                next,
            );

            expectValidGeneratedId(req.requestId);

            expect(next).toHaveBeenCalledTimes(1);

            expect(setHeader)
                .toHaveBeenCalledTimes(1);

            expect(setHeader)
                .toHaveBeenCalledWith(
                    REQUEST_ID_HEADER,
                    req.requestId,
                );

            if (typeof header === "string") {
                expect(req.requestId)
                    .not.toBe(header);
            }

            if (Array.isArray(header)) {
                expect(header)
                    .not.toContain(req.requestId);
            }
        },
    );
});