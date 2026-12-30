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

const EXPECTED_CSP = {
    "default-src": ["'none'"],
    "script-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "frame-ancestors": ["'none'"],
    "form-action": ["'none'"],
};

const EXPECTED_HEADERS: Record<string, string> = {
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "origin-agent-cluster": "?1",
    "x-dns-prefetch-control": "off",
    "x-download-options": "noopen",
    "x-permitted-cross-domain-policies": "none",
    "x-xss-protection": "0",
};

function parseCsp(
    value: string,
): Record<string, string[]> {
    const directives: Record<
        string,
        string[]
    > = {};

    const entries = value
        .split(";")
        .map(part => part.trim())
        .filter(part => part.length > 0);

    for (const entry of entries) {
        const [name, ...values] =
            entry.split(/\s+/);

        if (name === undefined || name === "") {
            throw new Error(
                "Invalid CSP directive",
            );
        }

        expect(
            Object.prototype.hasOwnProperty.call(
                directives,
                name,
            ),
        ).toBe(false);

        directives[name] = values;
    }

    return directives;
}

function expectSecurityHeaders(
    response: HttpResponse,
): void {
    const headers = response.headers;

    for (
        const [name, expected]
        of Object.entries(EXPECTED_HEADERS)
    ) {
        expect(
            headers[name],
            `Security header: ${name}`,
        ).toBe(expected);
    }

    const csp: unknown =
        headers["content-security-policy"];

    expect(typeof csp).toBe("string");

    if (typeof csp !== "string") {
        throw new Error(
            "Content-Security-Policy missing",
        );
    }

    expect(parseCsp(csp)).toEqual(
        EXPECTED_CSP,
    );

    expect(csp).not.toContain("'unsafe-inline'");

    expect(csp).not.toContain("'unsafe-eval'");

    expect(
        headers["content-security-policy-report-only"],
    ).toBeUndefined();

    expect(headers["x-powered-by"])
        .toBeUndefined();

    // HSTS is explicitly disabled in the Express layer.
    expect(headers["strict-transport-security"])
        .toBeUndefined();
}

describe("Production security response headers integration", () => {
    const runtime = useRealTestApplication();

    it("applies security headers to successful health responses", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/health",
        );

        expect(response.status).toBe(200);

        expect(response.body).toEqual({
            status: "ok",
        });

        expect(response.headers["cache-control"])
            .toBe("no-store");

        expectSecurityHeaders(response);
    });

    it("applies security headers to successful readiness responses", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/ready",
        );

        expect(response.status).toBe(200);

        expect(response.body).toEqual({
            status: "ready",
        });

        expect(response.headers["cache-control"])
            .toBe("no-store");

        expectSecurityHeaders(response);
    });

    it("preserves security headers on HEAD responses without a body", async () => {
        const client = runtime.createClient();

        const response = await client.head(
            "/health",
        );

        expect(response.status).toBe(200);

        expect(response.text ?? "").toBe("");

        expectSecurityHeaders(response);
    });

    it("preserves security headers on unknown route responses", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/security-header-unknown-route",
        );

        expect(response.status).toBe(404);

        expect(response.body.success).toBe(false);

        expect(response.body.code)
            .toBe("ROUTE_NOT_FOUND");

        expectSecurityHeaders(response);
    });

    it("preserves security headers when malformed JSON is rejected", async () => {
        const client = runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
                body: '{"title":',
            },
        );

        expect(response.status).toBe(400);

        expect(response.body.success).toBe(false);

        expect(response.body.code)
            .toBe("INVALID_JSON");

        expectSecurityHeaders(response);
    });

    it("preserves security headers for unsupported request media types", async () => {
        const client = runtime.createClient();

        const response = await client.post(
            "/api/posts",
            {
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

        expectSecurityHeaders(response);
    });

    it("preserves security headers on unauthenticated API responses", async () => {
        const client = runtime.createClient();

        const response = await client.get(
            "/api/mypage",
        );

        expect(response.status).toBe(401);

        expect(response.body.success).toBe(false);

        expectSecurityHeaders(response);
    });

    it("preserves security headers on successful preflight responses", async () => {
        const client = runtime.createClient();

        const response = await client.options(
            "/api/posts",
            {
                headers: {
                    "Access-Control-Request-Method":
                        "GET",
                },
            },
        );

        expect(response.status).toBe(204);

        expect(response.text ?? "").toBe("");

        expectSecurityHeaders(response);
    });
});