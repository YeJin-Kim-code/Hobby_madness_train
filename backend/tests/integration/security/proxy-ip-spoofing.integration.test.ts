import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";

import express from "express";

import type {
    Application,
    Request,
} from "express";

import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    normalizeClientIp,
    getClientIp,
} from "../../../src/utils/client-ip.util";

import {
    createIpRateLimitKey,
    createRequestIpRateLimitKey,
    createUserRateLimitKey,
} from "../../../src/utils/rate-limit-key.util";

import {
    useRealTestApplication,
} from "../../helpers/real-app.helper";

const loadCompiled = createRequire(
    path.resolve("package.json"),
);

function expectedIpHash(
    ip: string,
): string {
    return createHash("sha256")
        .update(`hobbystamp:rate-limit:v1:ip:${ip}`)
        .digest("hex");
}

const validIps = [
    {
        name: "IPv4",
        input: "192.0.2.10",
        expected: "192.0.2.10",
    },
    {
        name: "IPv4 with whitespace",
        input: " 192.0.2.10 ",
        expected: "192.0.2.10",
    },
    {
        name: "IPv4-mapped IPv6 dotted notation",
        input: "::ffff:192.0.2.10",
        expected: "192.0.2.10",
    },
    {
        name: "IPv4-mapped IPv6 hexadecimal notation",
        input: "::ffff:c000:20a",
        expected: "192.0.2.10",
    },
    {
        name: "uppercase IPv6",
        input: "2001:DB8::ABCD",
        expected: "2001:db8::abcd",
    },
    {
        name: "expanded IPv6",
        input:
            "2001:0db8:0000:0000:0000:0000:0000:0001",
        expected: "2001:db8::1",
    },
    {
        name: "IPv6 loopback",
        input: "::1",
        expected: "::1",
    },
    {
        name: "IPv4 loopback",
        input: "127.0.0.1",
        expected: "127.0.0.1",
    },
];

const invalidIps: {
    name: string;
    input: unknown;
}[] = [
    { name: "undefined", input: undefined },
    { name: "null", input: null },
    { name: "number", input: 1234 },
    { name: "object", input: {} },
    { name: "empty string", input: "" },
    { name: "invalid IPv4 octet", input: "999.0.0.1" },
    { name: "IPv4 with port", input: "192.0.2.10:80" },
    { name: "IPv6 zone identifier", input: "fe80::1%eth0" },
    {
        name: "forwarded address chain",
        input: "192.0.2.10,198.51.100.10",
    },
    { name: "IPv4 leading zero", input: "192.000.2.10" },
];

describe("Client IP normalization and rate limit subject identity", () => {
    it.each(validIps)(
        "normalizes $name to its canonical address",
        ({ input, expected }) => {
            expect(normalizeClientIp(input))
                .toBe(expected);

            expect(createIpRateLimitKey(input))
                .toBe(expectedIpHash(expected));

            expect(createIpRateLimitKey(input))
                .toMatch(/^[a-f0-9]{64}$/);
        },
    );

    it.each(invalidIps)(
        "rejects $name without generating a rate limit subject",
        ({ input }) => {
            expect(normalizeClientIp(input))
                .toBeNull();

            expect(() =>
                createIpRateLimitKey(input),
            ).toThrow(
                "Invalid rate limit client IP",
            );
        },
    );

    it("uses one subject hash for equivalent addresses and separates user identities", () => {
        const equivalentIps = [
            "192.0.2.10",
            " 192.0.2.10 ",
            "::ffff:192.0.2.10",
            "::ffff:c000:20a",
        ];

        const hashes = equivalentIps.map(
            createIpRateLimitKey,
        );

        expect(new Set(hashes).size).toBe(1);

        expect(hashes[0]).toBe(
            expectedIpHash("192.0.2.10"),
        );

        expect(createIpRateLimitKey("192.0.2.11"))
            .not.toBe(hashes[0]);

        const userHash = createUserRateLimitKey(1);

        expect(userHash).toBe(
            createHash("sha256")
                .update("hobbystamp:rate-limit:v1:user:1")
                .digest("hex"),
        );

        expect(userHash).not.toBe(hashes[0]);
    });
});

function createExpressRequestFixture(
    trustProxy: false | "loopback",
    peer: string,
    forwardedFor?: string,
    realIp?: string,
): Request {
    const app = express();

    app.set("trust proxy", trustProxy);

    const headers: Record<string, string> = {};

    if (forwardedFor !== undefined) {
        headers["x-forwarded-for"] =
            forwardedFor;
    }

    if (realIp !== undefined) {
        headers["x-real-ip"] = realIp;
    }

    const req = Object.create(
        express.request,
    ) as Request;

    // Use the real Express req.ip accessor with
    // a synthetic incoming connection.
    Object.defineProperties(req, {
        app: {
            value: app,
        },
        headers: {
            value: headers,
        },
        socket: {
            value: {
                remoteAddress: peer,
            },
        },
    });

    return req;
}

const proxyCases: {
    name: string;
    trustProxy: false | "loopback";
    peer: string;
    forwardedFor?: string;
    realIp?: string;
    expected: string | null;
}[] = [
    {
        name: "disabled trust rejects forged forwarding headers",
        trustProxy: false,
        peer: "192.0.2.10",
        forwardedFor: "203.0.113.20",
        realIp: "203.0.113.30",
        expected: "192.0.2.10",
    },
    {
        name: "disabled trust also ignores headers from loopback peers",
        trustProxy: false,
        peer: "127.0.0.1",
        forwardedFor: "203.0.113.20",
        expected: "127.0.0.1",
    },
    {
        name: "production trust rejects forwarding from an untrusted direct peer",
        trustProxy: "loopback",
        peer: "198.51.100.10",
        forwardedFor: "203.0.113.20",
        realIp: "203.0.113.30",
        expected: "198.51.100.10",
    },
    {
        name: "production trust accepts the address supplied through a loopback proxy",
        trustProxy: "loopback",
        peer: "127.0.0.1",
        forwardedFor: "192.0.2.10",
        expected: "192.0.2.10",
    },
    {
        name: "proxy chain stops at the nearest untrusted peer",
        trustProxy: "loopback",
        peer: "127.0.0.1",
        forwardedFor:
            "203.0.113.20, 198.51.100.10",
        expected: "198.51.100.10",
    },
    {
        name: "proxy chain traverses trusted loopback hops only",
        trustProxy: "loopback",
        peer: "127.0.0.1",
        forwardedFor:
            "192.0.2.10, 127.0.0.2, ::1",
        expected: "192.0.2.10",
    },
    {
        name: "X-Real-IP alone cannot override the connection address",
        trustProxy: "loopback",
        peer: "127.0.0.1",
        realIp: "203.0.113.30",
        expected: "127.0.0.1",
    },
    {
        name: "malformed address from a trusted proxy is rejected",
        trustProxy: "loopback",
        peer: "127.0.0.1",
        forwardedFor: "not-an-ip",
        expected: null,
    },
];

describe("Express proxy trust and spoofing protection", () => {
    it.each(proxyCases)(
        "$name",
        ({
            trustProxy,
            peer,
            forwardedFor,
            realIp,
            expected,
        }) => {
            const req =
                createExpressRequestFixture(
                    trustProxy,
                    peer,
                    forwardedFor,
                    realIp,
                );

            expect(getClientIp(req))
                .toBe(expected);

            if (expected === null) {
                expect(() =>
                    createRequestIpRateLimitKey(req),
                ).toThrow(
                    "Invalid rate limit client IP",
                );
            } else {
                expect(
                    createRequestIpRateLimitKey(req),
                ).toBe(expectedIpHash(expected));
            }
        },
    );
});

describe("Real API rate limit IP spoofing protection", () => {
    const runtime = useRealTestApplication();

    it("enforces one IP rate limit despite changing forged forwarding headers", async () => {
        const application = loadCompiled(
            "./dist/app.js",
        ) as {
            default: Application;
        };

        expect(
            application.default.get("trust proxy"),
        ).toBe(false);

        const source = runtime.getDataSource();

        const initialRows = await source.query(
            "SELECT subject_hash FROM rate_limit_counters WHERE scope = ?",
            ["PUBLIC"],
        );

        expect(initialRows).toHaveLength(0);

        vi.stubEnv(
            "RATE_LIMIT_PUBLIC_MAX",
            "2",
        );

        vi.stubEnv(
            "RATE_LIMIT_PUBLIC_WINDOW_SECONDS",
            "86400",
        );

        try {
            const client =
                runtime.createClient();

            const first = await client.get(
                "/api/posts",
                {
                    headers: {
                        "X-Forwarded-For":
                            "192.0.2.11",

                        "X-Real-IP":
                            "203.0.113.11",
                    },
                },
            );

            expect(first.status).toBe(200);

            const second = await client.get(
                "/api/posts",
                {
                    headers: {
                        "X-Forwarded-For":
                            "192.0.2.12",

                        "X-Real-IP":
                            "203.0.113.12",
                    },
                },
            );

            expect(second.status).toBe(200);

            const third = await client.get(
                "/api/posts",
                {
                    headers: {
                        "X-Forwarded-For":
                            "192.0.2.13",

                        "X-Real-IP":
                            "203.0.113.13",
                    },
                },
            );

            expect(third.status).toBe(429);

            expect(third.body.success)
                .toBe(false);

            expect(third.body.code)
                .toBe("RATE_LIMIT_EXCEEDED");

            expect(third.body.requestId)
                .toBe(third.headers["x-request-id"]);

            expect(
                Number(third.headers["retry-after"]),
            ).toBeGreaterThan(0);

            expect(third.headers["cache-control"])
                .toBe("no-store");

            const rows = await source.query(
                [
                    "SELECT subject_hash AS subjectHash,",
                    "request_count AS requestCount",
                    "FROM rate_limit_counters",
                    "WHERE scope = ?",
                ].join(" "),
                ["PUBLIC"],
            ) as {
                subjectHash: string;
                requestCount: number | string;
            }[];

            expect(rows).toHaveLength(1);

            const row = rows[0];

            if (!row) {
                throw new Error(
                    "Expected one rate limit subject",
                );
            }

            expect(Number(row.requestCount))
                .toBe(3);

            expect([
                expectedIpHash("127.0.0.1"),
                expectedIpHash("::1"),
            ]).toContain(row.subjectHash);

            for (const forged of [
                "192.0.2.11",
                "192.0.2.12",
                "192.0.2.13",
                "203.0.113.11",
                "203.0.113.12",
                "203.0.113.13",
            ]) {
                expect(row.subjectHash)
                    .not.toBe(expectedIpHash(forged));
            }
        } finally {
            vi.unstubAllEnvs();
        }
    });
});