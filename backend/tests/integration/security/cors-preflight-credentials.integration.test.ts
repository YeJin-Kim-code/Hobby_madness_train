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

const DENIED_ORIGIN =
    "https://untrusted.example.invalid";

const ALLOWED_METHODS = [
    "GET",
    "HEAD",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
];

const ALLOWED_HEADERS = [
    "authorization",
    "content-type",
    "idempotency-key",
];

const SYNTHETIC_COOKIE =
    "fixture_cookie=fixture-value-not-real";

function headerTokens(
    value: unknown,
): string[] {
    if (typeof value !== "string") {
        throw new Error(
            "Expected comma-separated header",
        );
    }

    return value
        .split(",")
        .map(token => token.trim().toLowerCase())
        .filter(token => token.length > 0);
}

function expectCredentialPermission(
    response: HttpResponse,
): void {
    expect(
        response.headers[
            "access-control-allow-origin"
        ],
    ).toBe(TEST_ORIGIN);

    expect(
        response.headers[
            "access-control-allow-credentials"
        ],
    ).toBe("true");

    expect(
        response.headers[
            "access-control-allow-origin"
        ],
    ).not.toBe("*");

    expect(
        headerTokens(response.headers.vary),
    ).toContain("origin");
}

function expectAllowedPreflight(
    response: HttpResponse,
): void {
    expect(response.status).toBe(204);

    expect(response.text ?? "").toBe("");

    expectCredentialPermission(response);

    const methods = headerTokens(
        response.headers[
            "access-control-allow-methods"
        ],
    );

    expect([...methods].sort()).toEqual(
        ALLOWED_METHODS
            .map(method => method.toLowerCase())
            .sort(),
    );

    const headers = headerTokens(
        response.headers[
            "access-control-allow-headers"
        ],
    );

    expect([...headers].sort()).toEqual(
        [...ALLOWED_HEADERS].sort(),
    );

    expect(methods).not.toContain("*");
    expect(headers).not.toContain("*");

    expect(response.headers["set-cookie"])
        .toBeUndefined();
}

function expectNoCorsPermission(
    response: HttpResponse,
): void {
    for (const header of [
        "access-control-allow-origin",
        "access-control-allow-credentials",
        "access-control-allow-methods",
        "access-control-allow-headers",
        "access-control-expose-headers",
    ]) {
        expect(response.headers[header])
            .toBeUndefined();
    }
}

describe("CORS preflight and credential policy", () => {
    const runtime = useRealTestApplication();

    it.each(ALLOWED_METHODS)(
        "allows preflight for configured method %s",
        async method => {
            const client =
                runtime.createClient();

            const response = await client.options(
                "/api/posts",
                {
                    origin: TEST_ORIGIN,
                    headers: {
                        "Access-Control-Request-Method":
                            method,
                    },
                },
            );

            expectAllowedPreflight(response);

            expect(
                headerTokens(
                    response.headers[
                        "access-control-allow-methods"
                    ],
                ),
            ).toContain(method.toLowerCase());
        },
    );

    it("returns the explicit allowed header list for mixed-case requested headers", async () => {
        const client = runtime.createClient();

        const response = await client.options(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
                headers: {
                    "Access-Control-Request-Method":
                        "POST",

                    "Access-Control-Request-Headers":
                        "Content-Type, AUTHORIZATION, Idempotency-Key",
                },
            },
        );

        expectAllowedPreflight(response);

        const allowedHeaders = headerTokens(
            response.headers[
                "access-control-allow-headers"
            ],
        );

        for (const name of ALLOWED_HEADERS) {
            expect(allowedHeaders)
                .toContain(name);
        }
    });

    it("does not grant permission for unconfigured methods or headers", async () => {
        const client = runtime.createClient();

        const response = await client.options(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
                headers: {
                    "Access-Control-Request-Method":
                        "TRACE",

                    "Access-Control-Request-Headers":
                        "X-Unregistered-Header",
                },
            },
        );

        // The OPTIONS response itself can succeed.
        // Permission is determined by the allow lists.
        expectAllowedPreflight(response);

        const methods = headerTokens(
            response.headers[
                "access-control-allow-methods"
            ],
        );

        const headers = headerTokens(
            response.headers[
                "access-control-allow-headers"
            ],
        );

        expect(methods).not.toContain("trace");

        expect(headers)
            .not.toContain("x-unregistered-header");
    });

    it("allows authentication API preflight from the configured origin", async () => {
        const client = runtime.createClient();

        const response = await client.options(
            "/api/auth/login",
            {
                origin: TEST_ORIGIN,
                headers: {
                    "Access-Control-Request-Method":
                        "POST",

                    "Access-Control-Request-Headers":
                        "content-type",
                },
            },
        );

        expectAllowedPreflight(response);
    });

    const deniedPreflightCases: {
        name: string;
        origin: string | false;
    }[] = [
        {
            name: "disallowed origin",
            origin: DENIED_ORIGIN,
        },
        {
            name: "missing origin",
            origin: false,
        },
    ];

    it.each(deniedPreflightCases)(
        "does not grant preflight permissions for $name",
        async ({ origin }) => {
            const client =
                runtime.createClient();

            const response = await client.options(
                "/cors-preflight-unknown-route",
                {
                    origin,
                    headers: {
                        "Access-Control-Request-Method":
                            "POST",

                        "Access-Control-Request-Headers":
                            "authorization,content-type",
                    },
                },
            );

            expect(response.status).toBe(404);

            expectNoCorsPermission(response);

            expect(response.headers["set-cookie"])
                .toBeUndefined();
        },
    );

    it("allows credentials on actual cookie-bearing requests from the configured origin", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
                headers: {
                    Cookie: SYNTHETIC_COOKIE,
                },
            },
        );

        expect(response.status).toBe(200);

        expectCredentialPermission(response);

        expect(response.headers["set-cookie"])
            .toBeUndefined();
    });

    it("does not grant credentials to cookie-bearing requests from a disallowed origin", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/api/posts",
            {
                origin: DENIED_ORIGIN,
                headers: {
                    Cookie: SYNTHETIC_COOKIE,
                },
            },
        );

        expect(response.status).toBe(200);

        expectNoCorsPermission(response);

        expect(response.headers["set-cookie"])
            .toBeUndefined();
    });

    it("preserves allowed credential headers for authentication API error responses", async () => {
        const client = runtime.createClient();

        const response = await client.post(
            "/api/auth/login",
            {
                origin: TEST_ORIGIN,

                body: '{"email":',

                headers: {
                    Cookie: SYNTHETIC_COOKIE,
                },
            },
        );

        expect(response.status).toBe(400);

        expect(response.body.code)
            .toBe("INVALID_JSON");

        expectCredentialPermission(response);

        expect(response.headers["set-cookie"])
            .toBeUndefined();
    });

    it("does not grant authentication preflight credentials to a disallowed origin", async () => {
        const client = runtime.createClient();

        const response = await client.options(
            "/api/auth/login",
            {
                origin: DENIED_ORIGIN,
                headers: {
                    "Access-Control-Request-Method":
                        "POST",

                    "Access-Control-Request-Headers":
                        "content-type,authorization",
                },
            },
        );

        expect(response.status).toBeLessThan(500);

        expectNoCorsPermission(response);

        expect(response.headers["set-cookie"])
            .toBeUndefined();
    });
});