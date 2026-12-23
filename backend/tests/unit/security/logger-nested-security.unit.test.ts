import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    createLogger,
} from "../../../src/utils/logger";

import {
    sanitizeLogValue,
} from "../../../src/utils/log-sanitizer";

import {
    SafeTypeOrmLogger,
} from "../../../src/utils/typeorm-logger";

const REDACTED = "[REDACTED]";
const SECRET_PREFIX = "fixture-private-";

function secret(name: string): string {
    return `${SECRET_PREFIX}${name}-not-real`;
}

function createCapturedLogger() {
    const chunks: string[] = [];

    const instance = createLogger(
        {},
        {
            write(chunk: string): void {
                chunks.push(chunk);
            },
        },
    );

    function raw(): string {
        return chunks.join("");
    }

    function records(): Record<string, unknown>[] {
        return raw()
            .split("\n")
            .filter(line => line.length > 0)
            .map(line =>
                JSON.parse(line) as Record<string, unknown>,
            );
    }

    function single(): Record<string, unknown> {
        const entries = records();

        expect(entries).toHaveLength(1);

        const entry = entries[0];

        if (entry === undefined) {
            throw new Error("Expected one JSON log record");
        }

        return entry;
    }

    function expectNoDisclosure(): void {
        expect(raw()).not.toContain(SECRET_PREFIX);
    }

    return {
        instance,
        raw,
        records,
        single,
        expectNoDisclosure,
    };
}

describe("Nested logger security protection", () => {
    beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("LOG_LEVEL", "info");
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("removes authentication headers and request bodies from nested request metadata", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "security.request",
                request: {
                    method: "POST",
                    headers: {
                        authorization: secret("bearer"),
                        cookie: secret("cookie"),
                        "proxy-authorization":
                            secret("proxy"),
                        "content-type":
                            "application/json",
                    },
                    body: {
                        password: secret("password"),
                        data: secret("body-data"),
                    },
                },
            },
            "Request metadata",
        );

        expect(capture.single().request).toEqual({
            method: "POST",
            headers: {
                "content-type": "application/json",
            },
        });

        capture.expectNoDisclosure();
    });

    it("removes response cookies and response bodies", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "security.response",
                response: {
                    statusCode: 200,
                    headers: {
                        "set-cookie": [
                            secret("refresh-cookie"),
                            secret("session-cookie"),
                        ],
                        "content-type":
                            "application/json",
                    },
                    responseBody: {
                        accessToken: secret("access"),
                    },
                },
            },
            "Response metadata",
        );

        expect(capture.single().response).toEqual({
            statusCode: 200,
            headers: {
                "content-type": "application/json",
            },
        });

        capture.expectNoDisclosure();
    });

    it("protects sensitive values inside nested arrays", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "security.array",
                users: [
                    {
                        id: 1,
                        email: secret("email-one"),
                        password: secret("password-one"),
                    },
                    {
                        id: 2,
                        email: secret("email-two"),
                        accessToken: secret("access-two"),
                    },
                ],
            },
            "Array metadata",
        );

        expect(capture.single().users).toEqual([
            {
                id: 1,
                email: REDACTED,
            },
            {
                id: 2,
                email: REDACTED,
            },
        ]);

        capture.expectNoDisclosure();
    });

    it("protects sensitive fields beyond Pino wildcard depth", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "security.deep",
                context: {
                    layerOne: {
                        layerTwo: {
                            layerThree: {
                                layerFour: {
                                    authorization:
                                        secret("deep-auth"),
                                    accessToken:
                                        secret("deep-access"),
                                    email:
                                        secret("deep-email"),
                                    id: 42,
                                },
                            },
                        },
                    },
                },
            },
            "Deep metadata",
        );

        expect(capture.single().context).toEqual({
            layerOne: {
                layerTwo: {
                    layerThree: {
                        layerFour: {
                            email: REDACTED,
                            id: 42,
                        },
                    },
                },
            },
        });

        capture.expectNoDisclosure();
    });

    it("normalizes credential key casing and separator variations", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "security.aliases",
                credentials: {
                    "AUTHORIZATION":
                        secret("uppercase-auth"),
                    "aUtHoRiZaTiOn":
                        secret("mixed-auth"),
                    "access-token":
                        secret("hyphen-access"),
                    "refresh_TOKEN":
                        secret("underscore-refresh"),
                    "X-API-KEY":
                        secret("api-header"),
                    "PASSWORD_CONFIRMATION":
                        secret("confirmation"),
                    "AWS_SECRET_ACCESS_KEY":
                        secret("aws-secret"),
                    "EMAIL":
                        secret("uppercase-email"),
                    "Idempotency_Key":
                        secret("idempotency"),
                    id: 7,
                },
            },
            "Credential aliases",
        );

        expect(capture.single().credentials).toEqual({
            EMAIL: REDACTED,
            Idempotency_Key: REDACTED,
            id: 7,
        });

        capture.expectNoDisclosure();
    });

    it("excludes complete sensitive request and response payload fields", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "security.payload",
                context: {
                    body: {
                        message: secret("body"),
                    },
                    payload: secret("payload"),
                    requestData: secret("request-data"),
                    responseData: secret("response-data"),
                    rawRequest: secret("raw-request"),
                    rawResponse: secret("raw-response"),
                    rawHeaders: secret("raw-headers"),
                    rawTrailers: secret("raw-trailers"),
                    statusCode: 201,
                },
            },
            "Payload protection",
        );

        expect(capture.single().context).toEqual({
            statusCode: 201,
        });

        capture.expectNoDisclosure();
    });

    it("sanitizes sensitive child logger bindings before logging", () => {
        const capture = createCapturedLogger();

        const child = capture.instance.child({
            requestId:
                "79400000-0000-4000-8000-000000000001",
            authorization: secret("child-auth"),
            user: {
                id: 10,
                password: secret("child-password"),
                email: secret("child-email"),
            },
        });

        child.info(
            { event: "security.child" },
            "Child logger",
        );

        const record = capture.single();

        expect(record.requestId).toBe(
            "79400000-0000-4000-8000-000000000001",
        );

        expect(record).not.toHaveProperty(
            "authorization",
        );

        expect(record.user).toEqual({
            id: 10,
            email: REDACTED,
        });

        capture.expectNoDisclosure();
    });

    it("preserves safe inherited grandchild bindings without credential leakage", () => {
        const capture = createCapturedLogger();

        const child = capture.instance.child({
            requestId:
                "79400000-0000-4000-8000-000000000002",
            accessToken: secret("parent-token"),
        });

        const grandchild = child.child({
            operation: "post.create",
            refreshToken: secret("grandchild-refresh"),
            metadata: {
                apiKey: secret("grandchild-key"),
                email: secret("grandchild-email"),
                postId: 15,
            },
        });

        grandchild.info(
            {
                event: "security.grandchild",
                statusCode: 201,
            },
            "Grandchild logger",
        );

        const record = capture.single();

        expect(record).toMatchObject({
            requestId:
                "79400000-0000-4000-8000-000000000002",
            operation: "post.create",
            statusCode: 201,
        });

        expect(record.metadata).toEqual({
            email: REDACTED,
            postId: 15,
        });

        expect(record).not.toHaveProperty("accessToken");
        expect(record).not.toHaveProperty("refreshToken");

        capture.expectNoDisclosure();
    });

    it("does not execute getters while sanitizing log metadata", () => {
        const capture = createCapturedLogger();

        const getter = vi.fn(() =>
            secret("getter-result"),
        );

        const metadata = {
            id: 3,
        };

        Object.defineProperty(metadata, "displayName", {
            enumerable: true,
            get: getter,
        });

        Object.defineProperty(metadata, "password", {
            enumerable: true,
            get: getter,
        });

        capture.instance.info(
            {
                event: "security.accessor",
                metadata,
            },
            "Accessor protection",
        );

        expect(getter).not.toHaveBeenCalled();

        expect(capture.single().metadata).toEqual({
            id: 3,
            displayName: "[ACCESSOR_OMITTED]",
        });

        capture.expectNoDisclosure();
    });

    it("safely handles circular references without exposing credentials", () => {
        const capture = createCapturedLogger();

        const node: Record<string, unknown> = {
            id: 55,
            password: secret("circular-password"),
        };

        node.self = node;

        capture.instance.info(
            {
                event: "security.circular",
                context: node,
            },
            "Circular metadata",
        );

        expect(capture.single().context).toEqual({
            id: 55,
            self: "[CIRCULAR]",
        });

        capture.expectNoDisclosure();
    });

    it("stops traversing metadata beyond the configured maximum depth", () => {
        let input: Record<string, unknown> = {
            password: secret("depth-password"),
            displayName: secret("depth-hidden-value"),
        };

        for (let depth = 0; depth < 25; depth++) {
            input = {
                next: input,
            };
        }

        const output = sanitizeLogValue(input);
        let current: unknown = output;

        for (let depth = 0; depth <= 20; depth++) {
            if (
                current === null ||
                typeof current !== "object"
            ) {
                throw new Error(
                    "Unexpected sanitized depth",
                );
            }

            current = (
                current as Record<string, unknown>
            ).next;
        }

        expect(current).toBe("[MAX_DEPTH]");

        expect(JSON.stringify(output))
            .not.toContain(SECRET_PREFIX);
    });

    it("preserves original nested objects and arrays after logging", () => {
        const capture = createCapturedLogger();

        const input = {
            event: "security.integrity",
            context: {
                users: [
                    {
                        id: 1,
                        email: secret("original-email"),
                        password:
                            secret("original-password"),
                    },
                ],
                accessToken:
                    secret("original-access"),
            },
        };

        const before = JSON.stringify(input);

        capture.instance.info(
            input,
            "Original input protection",
        );

        expect(JSON.stringify(input)).toBe(before);

        expect(capture.single().context).toEqual({
            users: [
                {
                    id: 1,
                    email: REDACTED,
                },
            ],
        });

        capture.expectNoDisclosure();
    });

    it("serializes a direct Error without leaking its message stack or cause", () => {
        const capture = createCapturedLogger();

        const error = Object.assign(
            new Error(secret("error-message")),
            {
                code: "ECONNRESET",
                statusCode: 503,
                cause: new Error(secret("error-cause")),
                password: secret("error-password"),
            },
        );

        capture.instance.error(error);

        const record = capture.single();

        expect(record.event).toBe("app.log");
        expect(record.msg).toBe("Operation failed");

        expect(record.err).toEqual({
            type: "Error",
            code: "ECONNRESET",
            statusCode: 503,
        });

        capture.expectNoDisclosure();
    });

    it.each(["err", "error"] as const)(
        "safely serializes the %s metadata field",
        field => {
            const capture = createCapturedLogger();

            capture.instance.error({
                event: "security.error",
                [field]: {
                    name: "QueryFailedError",
                    code: "ER_DUP_ENTRY",
                    statusCode: 409,
                    message: secret("exception-message"),
                    stack: secret("exception-stack"),
                    query: secret("exception-query"),
                    parameters: [
                        secret("exception-parameter"),
                    ],
                    password: secret("exception-password"),
                },
            });

            const record = capture.single();

            expect(record[field]).toEqual({
                type: "QueryFailedError",
                code: "ER_DUP_ENTRY",
                statusCode: 409,
            });

            expect(record.msg)
                .toBe("Operation failed");

            expect(record.event)
                .toBe("security.error");

            capture.expectNoDisclosure();
        },
    );

    it("prevents raw SQL parameters schema messages and driver details from leaking", () => {
        const capture = createCapturedLogger();

        const dbLogger = new SafeTypeOrmLogger(
            capture.instance,
        );

        const sql = secret("sql-query");
        const parameters = [
            secret("sql-parameter"),
        ];

        const error = Object.assign(
            new Error(secret("database-error")),
            {
                code: "ER_DUP_ENTRY",
            },
        );

        dbLogger.logQuery(sql, parameters);

        dbLogger.logSchemaBuild(
            secret("schema-message"),
        );

        dbLogger.logMigration(
            secret("migration-message"),
        );

        dbLogger.logQueryError(
            error,
            sql,
            parameters,
        );

        dbLogger.logQuerySlow(
            250,
            sql,
            parameters,
        );

        dbLogger.log(
            "warn",
            secret("driver-warning"),
        );

        const records = capture.records();

        expect(records).toHaveLength(3);

        expect(records[0]).toMatchObject({
            level: 50,
            event: "db.query.failed",
            errorType: "Error",
            errorCode: "ER_DUP_ENTRY",
            msg: "Database query failed",
        });

        expect(records[1]).toMatchObject({
            level: 40,
            event: "db.query.slow",
            durationMs: 250,
            msg: "Slow database query",
        });

        expect(records[2]).toMatchObject({
            level: 40,
            event: "db.driver.warning",
            msg: "Database driver warning",
        });

        for (const record of records) {
            expect(record).not.toHaveProperty("query");
            expect(record).not.toHaveProperty("parameters");
            expect(record).not.toHaveProperty("stack");
        }

        capture.expectNoDisclosure();
    });
});