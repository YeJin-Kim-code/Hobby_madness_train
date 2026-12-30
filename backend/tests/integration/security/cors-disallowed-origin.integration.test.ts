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

const deniedOrigins = [
    {
        name: "unregistered domain",
        origin: "https://untrusted.example.invalid",
    },
    {
        name: "different port",
        origin: "http://localhost:5174",
    },
    {
        name: "different protocol",
        origin: "https://localhost:5173",
    },
    {
        name: "lookalike domain",
        origin:
            "http://localhost.example.invalid:5173",
    },
    {
        name: "loopback IP instead of configured hostname",
        origin: "http://127.0.0.1:5173",
    },
    {
        name: "trailing slash",
        origin: "http://localhost:5173/",
    },
    {
        name: "null origin",
        origin: "null",
    },
    {
        name: "wildcard origin",
        origin: "*",
    },
    {
        name: "uppercase hostname",
        origin: "http://LOCALHOST:5173",
    },
];

function expectNoCorsPermission(
    response: HttpResponse,
): void {
    const forbiddenHeaders = [
        "access-control-allow-origin",
        "access-control-allow-credentials",
        "access-control-expose-headers",
        "access-control-allow-methods",
        "access-control-allow-headers",
    ];

    for (const name of forbiddenHeaders) {
        expect(
            response.headers[name],
            `Unexpected CORS permission: ${name}`,
        ).toBeUndefined();
    }

    expect(
        response.headers["x-request-id"],
    ).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
}

describe("Disallowed origin CORS integration", () => {
    const runtime = useRealTestApplication();

    it.each(deniedOrigins)(
        "does not grant CORS access to $name",
        async ({ origin }) => {
            const client =
                runtime.createClient();

            const response = await client.get(
                "/api/posts",
                {
                    origin,
                },
            );

            // A public API remains callable, but
            // does not grant cross-origin browser access.
            expect(response.status).toBe(200);

            expectNoCorsPermission(response);
        },
    );

    it("does not grant CORS permissions when Origin is absent", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/api/posts",
            {
                origin: false,
            },
        );

        expect(response.status).toBe(200);

        expectNoCorsPermission(response);
    });

    const deniedAuthOrigins = [
        "https://untrusted.example.invalid",
        "http://localhost:5174",
        "http://localhost.example.invalid:5173",
        "null",
    ];

    it.each(deniedAuthOrigins)(
        "rejects authentication requests from %s before JSON parsing",
        async origin => {
            const client =
                runtime.createClient();

            const response = await client.post(
                "/api/auth/login",
                {
                    origin,
                    body: '{"email":',
                },
            );

            expect(response.status).toBe(403);

            expect(response.body.success)
                .toBe(false);

            expect(response.body.code)
                .not.toBe("INVALID_JSON");

            expectNoCorsPermission(response);
        },
    );

    it("does not carry allowed origin headers into a later disallowed response", async () => {
        const client = runtime.createClient();

        const allowed = await client.get(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
            },
        );

        expect(allowed.status).toBe(200);

        expect(
            allowed.headers[
                "access-control-allow-origin"
            ],
        ).toBe(TEST_ORIGIN);

        const denied = await client.get(
            "/api/posts",
            {
                origin:
                    "https://untrusted.example.invalid",
            },
        );

        expect(denied.status).toBe(200);

        expectNoCorsPermission(denied);

        const allowedAgain = await client.get(
            "/api/posts",
            {
                origin: TEST_ORIGIN,
            },
        );

        expect(allowedAgain.status).toBe(200);

        expect(
            allowedAgain.headers[
                "access-control-allow-origin"
            ],
        ).toBe(TEST_ORIGIN);

        const requestIds = [
            allowed.headers["x-request-id"],
            denied.headers["x-request-id"],
            allowedAgain.headers["x-request-id"],
        ];

        expect(new Set(requestIds).size)
            .toBe(3);
    });
});