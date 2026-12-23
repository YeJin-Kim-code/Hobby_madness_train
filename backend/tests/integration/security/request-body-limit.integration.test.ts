import {
    describe,
    expect,
    it,
} from "vitest";

import type {
    Response as HttpResponse,
} from "supertest";

import {
    useRealTestApplication,
} from "../../helpers/real-app.helper";

const BODY_LIMIT_BYTES = 100 * 1024;

function createAsciiJson(
    targetBytes: number,
): string {
    const overhead = Buffer.byteLength(
        JSON.stringify({ data: "" }),
        "utf8",
    );

    const body = JSON.stringify({
        data: "a".repeat(
            targetBytes - overhead,
        ),
    });

    expect(Buffer.byteLength(body, "utf8"))
        .toBe(targetBytes);

    return body;
}

function createUnicodeJson(
    targetBytes: number,
): string {
    const overhead = Buffer.byteLength(
        JSON.stringify({ data: "" }),
        "utf8",
    );

    const availableBytes =
        targetBytes - overhead;

    const unicodeByteLength =
        Buffer.byteLength("가", "utf8");

    const unicodeCount = Math.floor(
        availableBytes / unicodeByteLength,
    );

    const remaining =
        availableBytes % unicodeByteLength;

    const body = JSON.stringify({
        data:
            "가".repeat(unicodeCount) +
            "a".repeat(remaining),
    });

    expect(Buffer.byteLength(body, "utf8"))
        .toBe(targetBytes);

    expect(body.length)
        .toBeLessThan(targetBytes);

    return body;
}

function createUrlEncodedBody(
    targetBytes: number,
): string {
    const prefix = "data=";

    const body =
        prefix +
        "a".repeat(
            targetBytes - prefix.length,
        );

    expect(Buffer.byteLength(body, "utf8"))
        .toBe(targetBytes);

    return body;
}

function createFormParameters(
    count: number,
): string {
    const parameters = Array.from(
        { length: count },
        (_value, index) =>
            `field${index}=value${index}`,
    );

    const body = parameters.join("&");

    expect(body.split("&"))
        .toHaveLength(count);

    expect(Buffer.byteLength(body, "utf8"))
        .toBeLessThan(BODY_LIMIT_BYTES);

    return body;
}

function expectErrorContract(
    response: HttpResponse,
    status: number,
    code?: string,
): void {
    expect(response.status).toBe(status);

    expect(response.body.success).toBe(false);

    expect(response.body.data)
        .toBeUndefined();

    if (code !== undefined) {
        expect(response.body.code)
            .toBe(code);
    }

    expect(response.headers["x-request-id"])
        .toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );

    expect(response.body.requestId)
        .toBe(response.headers["x-request-id"]);

    expect(response.body.stack)
        .toBeUndefined();
}

const sizeCases = [
    {
        name: "one byte below the limit",
        bytes: BODY_LIMIT_BYTES - 1,
        status: 401,
    },
    {
        name: "exactly at the limit",
        bytes: BODY_LIMIT_BYTES,
        status: 401,
    },
    {
        name: "one byte above the limit",
        bytes: BODY_LIMIT_BYTES + 1,
        status: 413,
    },
];

describe("Actual Express request body limits", () => {
    const runtime = useRealTestApplication();

    async function expectNoRateLimitConsumption():
        Promise<void> {
        const source =
            runtime.getDataSource();

        const rows = await source.query(
            [
                "SELECT COUNT(*) AS total",
                "FROM rate_limit_counters",
            ].join(" "),
        ) as {
            total: number | string;
        }[];

        expect(rows).toHaveLength(1);

        const row = rows[0];

        if (!row) {
            throw new Error(
                "Rate limit count unavailable",
            );
        }

        expect(Number(row.total)).toBe(0);
    }

    async function verifyBodySizeResult(
        response: HttpResponse,
        expectedStatus: number,
    ): Promise<void> {
        if (expectedStatus === 413) {
            expectErrorContract(
                response,
                413,
                "PAYLOAD_TOO_LARGE",
            );

            await expectNoRateLimitConsumption();
        } else {
            expectErrorContract(
                response,
                401,
            );

            expect([
                "UNAUTHORIZED",
                "INVALID_TOKEN",
            ]).toContain(response.body.code);
        }
    }

    it.each(sizeCases)(
        "enforces ASCII JSON body size $name",
        async ({ bytes, status }) => {
            const client =
                runtime.createClient();

            const response = await client.post(
                "/api/posts",
                {
                    body: createAsciiJson(bytes),
                },
            );

            await verifyBodySizeResult(
                response,
                status,
            );
        },
    );

    const unicodeCases = [
        {
            name: "exact byte limit",
            bytes: BODY_LIMIT_BYTES,
            status: 401,
        },
        {
            name: "above byte limit",
            bytes: BODY_LIMIT_BYTES + 1,
            status: 413,
        },
    ];

    it.each(unicodeCases)(
        "measures UTF-8 byte length instead of character count at $name",
        async ({ bytes, status }) => {
            const client =
                runtime.createClient();

            const response = await client.post(
                "/api/posts",
                {
                    body: createUnicodeJson(bytes),
                },
            );

            await verifyBodySizeResult(
                response,
                status,
            );
        },
    );

    it.each(sizeCases)(
        "enforces URL-encoded body size $name",
        async ({ bytes, status }) => {
            const client =
                runtime.createClient();

            const response = await client.post(
                "/api/posts",
                {
                    body:
                        createUrlEncodedBody(bytes),

                    headers: {
                        "Content-Type":
                            "application/x-www-form-urlencoded",
                    },
                },
            );

            await verifyBodySizeResult(
                response,
                status,
            );
        },
    );

    const parameterCases = [
        {
            count: 100,
            status: 401,
        },
        {
            count: 101,
            status: 413,
        },
    ];

    it.each(parameterCases)(
        "enforces URL-encoded parameter limit for $count parameters",
        async ({ count, status }) => {
            const client =
                runtime.createClient();

            const response = await client.post(
                "/api/posts",
                {
                    body:
                        createFormParameters(count),

                    headers: {
                        "Content-Type":
                            "application/x-www-form-urlencoded",
                    },
                },
            );

            await verifyBodySizeResult(
                response,
                status,
            );
        },
    );

    it("rejects malformed JSON below the body size limit", async () => {
        const client =
            runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                body: '{"data":',
            },
        );

        expectErrorContract(
            response,
            400,
            "INVALID_JSON",
        );

        await expectNoRateLimitConsumption();
    });

    it("rejects unsupported content types before API execution", async () => {
        const client =
            runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                body: "fixture text body",

                headers: {
                    "Content-Type": "text/plain",
                },
            },
        );

        expectErrorContract(
            response,
            415,
            "UNSUPPORTED_MEDIA_TYPE",
        );

        await expectNoRateLimitConsumption();
    });

    it("rejects unsupported JSON character encoding", async () => {
        const client =
            runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                body: '{"data":"fixture"}',

                headers: {
                    "Content-Type":
                        "application/json; charset=iso-8859-1",
                },
            },
        );

        expectErrorContract(
            response,
            415,
            "UNSUPPORTED_MEDIA_TYPE",
        );

        await expectNoRateLimitConsumption();
    });

    it("rejects unsupported request content encoding", async () => {
        const client =
            runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                body: '{"data":"fixture"}',

                headers: {
                    "Content-Encoding":
                        "fixture-unsupported-encoding",
                },
            },
        );

        expectErrorContract(
            response,
            415,
            "UNSUPPORTED_MEDIA_TYPE",
        );

        await expectNoRateLimitConsumption();
    });
});