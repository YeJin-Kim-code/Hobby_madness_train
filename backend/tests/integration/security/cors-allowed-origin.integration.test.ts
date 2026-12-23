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

import {
    TEST_ORIGIN,
} from "../../helpers/http-client.helper";

function parseHeaderTokens(
    value: unknown,
): string[] {
    if (typeof value !== "string") {
        throw new Error(
            "Expected a comma-separated header",
        );
    }

    return value
        .split(",")
        .map(token =>
            token.trim().toLowerCase(),
        )
        .filter(token => token.length > 0);
}

function expectAllowedOriginHeaders(
    response: HttpResponse,
): void {
    const headers = response.headers;

    expect(
        headers["access-control-allow-origin"],
    ).toBe(TEST_ORIGIN);

    expect(
        headers["access-control-allow-origin"],
    ).not.toBe("*");

    const vary = parseHeaderTokens(
        headers["vary"],
    );

    expect(vary).toContain("origin");

    const exposedHeaders = parseHeaderTokens(
        headers["access-control-expose-headers"],
    );

    expect(
        [...exposedHeaders].sort(),
    ).toEqual([
        "retry-after",
        "x-request-id",
    ]);

    expect(
        headers["x-request-id"],
    ).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
}

function expectRequestIdCorrelation(
    response: HttpResponse,
): void {
    expect(response.body.requestId)
        .toBe(response.headers["x-request-id"]);
}

describe("Allowed origin CORS integration", () => {
    const runtime = useRealTestApplication();

    it("returns the exact configured origin on public API responses", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
            },
        );

        expect(response.status).toBe(200);

        expectAllowedOriginHeaders(response);
    });

    it("preserves allowed origin headers on HEAD responses", async () => {
        const client = runtime.createClient();

        const response = await client.head(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
            },
        );

        expect(response.status).toBe(200);

        expect(response.text ?? "").toBe("");

        expectAllowedOriginHeaders(response);
    });

    it("preserves allowed origin headers on unknown route errors", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/cors-allowed-origin-unknown-route",
            {
                origin: TEST_ORIGIN,
            },
        );

        expect(response.status).toBe(404);

        expect(response.body.success).toBe(false);

        expect(response.body.code)
            .toBe("ROUTE_NOT_FOUND");

        expectAllowedOriginHeaders(response);

        expectRequestIdCorrelation(response);
    });

    it("preserves allowed origin headers when malformed JSON is rejected", async () => {
        const client = runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
                body: '{"title":',
            },
        );

        expect(response.status).toBe(400);

        expect(response.body.success).toBe(false);

        expect(response.body.code)
            .toBe("INVALID_JSON");

        expectAllowedOriginHeaders(response);

        expectRequestIdCorrelation(response);
    });

    it("preserves allowed origin headers for unsupported media types", async () => {
        const client = runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
                body: "fixture text body",
                headers: {
                    "Content-Type": "text/plain",
                },
            },
        );

        expect(response.status).toBe(415);

        expect(response.body.success).toBe(false);

        expect(response.body.code)
            .toBe("UNSUPPORTED_MEDIA_TYPE");

        expectAllowedOriginHeaders(response);

        expectRequestIdCorrelation(response);
    });

    it("allows the configured origin to receive authentication error responses", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/api/mypage",
            {
                origin: TEST_ORIGIN,
            },
        );

        expect(response.status).toBe(401);

        expect(response.body.success).toBe(false);

        expectAllowedOriginHeaders(response);

        expectRequestIdCorrelation(response);
    });

    it("accepts the configured origin through the authentication origin guard", async () => {
        const client = runtime.createClient();

        const response = await client.post(
            "/api/auth/login",
            {
                origin: TEST_ORIGIN,
                body: '{"email":',
            },
        );

        expect(response.status).toBe(400);

        expect(response.body.success).toBe(false);

        expect(response.body.code)
            .toBe("INVALID_JSON");

        expectAllowedOriginHeaders(response);

        expectRequestIdCorrelation(response);
    });
});