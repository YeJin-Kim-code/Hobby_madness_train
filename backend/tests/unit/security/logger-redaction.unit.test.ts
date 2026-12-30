import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import pino from "pino";

import {
    REDACTED_VALUE,
    SENSITIVE_LOG_KEYS,
    createLoggerRedaction,
} from "../../../src/config/logger-redaction.config";

import {
    createLogger,
} from "../../../src/utils/logger";

const EXPECTED_KEYS = [
    "password",
    "passwordHash",
    "password_hash",
    "newPassword",
    "currentPassword",
    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "token",
    "authorization",
    "Authorization",
    "cookie",
    "Cookie",
    "set-cookie",
    "Set-Cookie",
    "jwtSecret",
    "JWT_SECRET",
    "secret",
    "clientSecret",
    "apiKey",
    "api_key",
    "GROQ_API_KEY",
    "DB_PASSWORD",
    "DB_USERNAME",
    "DB_USER",
    "DB_HOST",
    "DB_DATABASE",
    "databaseUrl",
    "DATABASE_URL",
    "email",
    "idempotencyKey",
    "idempotency-key",
    "Idempotency-Key",
    "prompt",
    "systemPrompt",
    "userPrompt",
    "aiResponse",
    "providerResponse",
] as const;

function createOutputCapture() {
    const chunks: string[] = [];

    const destination = {
        write(chunk: string): void {
            chunks.push(chunk);
        },
    };

    function raw(): string {
        return chunks.join("");
    }

    function record(): Record<string, unknown> {
        const lines = raw()
            .split("\n")
            .filter(line => line.length > 0);

        expect(lines).toHaveLength(1);

        const line = lines[0];

        if (line === undefined) {
            throw new Error("Expected one log record");
        }

        return JSON.parse(line) as Record<string, unknown>;
    }

    return {
        destination,
        raw,
        record,
    };
}

function createCapturedLogger() {
    const capture = createOutputCapture();

    const instance = createLogger(
        {},
        capture.destination,
    );

    return {
        ...capture,
        instance,
    };
}

function syntheticValue(index: number): string {
    return `fixture-sensitive-value-${index}-not-real`;
}

const sensitiveCases = EXPECTED_KEYS.map(
    (key, index) => ({
        key,
        value: syntheticValue(index),
    }),
);

const EXPECTED_EXCLUDED_KEYS = new Set<string>([
    "password",
    "passwordHash",
    "password_hash",
    "newPassword",
    "currentPassword",
    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "token",
    "authorization",
    "Authorization",
    "cookie",
    "Cookie",
    "set-cookie",
    "Set-Cookie",
    "jwtSecret",
    "JWT_SECRET",
    "secret",
    "clientSecret",
    "apiKey",
    "api_key",
    "GROQ_API_KEY",
    "DB_PASSWORD",
    "databaseUrl",
    "DATABASE_URL",
]);

function expectApplicationRedaction(
    record: Record<string, unknown>,
    key: string,
): void {
    if (EXPECTED_EXCLUDED_KEYS.has(key)) {
        expect(
            Object.prototype.hasOwnProperty.call(
                record,
                key,
            ),
        ).toBe(false);

        expect(record[key]).toBeUndefined();
    } else {
        expect(
            Object.prototype.hasOwnProperty.call(
                record,
                key,
            ),
        ).toBe(true);

        expect(record[key]).toBe(REDACTED_VALUE);
    }
}

describe("Logger sensitive information redaction", () => {
    beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("LOG_LEVEL", "info");
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("defines the complete redaction policy without duplicate paths", () => {
        const redaction = createLoggerRedaction();

        expect(REDACTED_VALUE).toBe("[REDACTED]");

        expect([...SENSITIVE_LOG_KEYS].sort())
            .toEqual([...EXPECTED_KEYS].sort());

        expect(SENSITIVE_LOG_KEYS).toHaveLength(39);

        expect(EXPECTED_EXCLUDED_KEYS.size)
            .toBe(26);

        expect(
            EXPECTED_KEYS.filter(
                key => !EXPECTED_EXCLUDED_KEYS.has(key),
            ),
        ).toHaveLength(13);

        expect(redaction.censor)
            .toBe("[REDACTED]");

        expect(redaction.remove).toBe(false);

        expect(redaction.paths).toHaveLength(156);

        expect(new Set(redaction.paths).size)
            .toBe(156);
    });

    it.each(sensitiveCases)(
        "redacts $key through both Pino policy and application logger",
        ({ key, value }) => {
            const redaction = createLoggerRedaction();

            const expectedSegment = key.includes("-")
                ? `["${key}"]`
                : key;

            expect(redaction.paths)
                .toContain(expectedSegment);

            for (const prefix of ["*", "*.*", "*.*.*"]) {
                const expectedPath =
                    key.includes("-")
                        ? `${prefix}${expectedSegment}`
                        : `${prefix}.${expectedSegment}`;

                expect(redaction.paths)
                    .toContain(expectedPath);
            }

            const directCapture = createOutputCapture();

            const directLogger = pino(
                {
                    level: "info",
                    base: null,
                    timestamp: false,
                    redact: redaction,
                },
                directCapture.destination,
            );

            directLogger.info(
                {
                    [key]: value,
                    statusCode: 200,
                },
                "Redaction policy verification",
            );

            expect(directCapture.record()[key])
                .toBe(REDACTED_VALUE);

            expect(directCapture.raw())
                .not.toContain(value);

            expect(directCapture.record().statusCode)
                .toBe(200);

            const appCapture = createCapturedLogger();

            appCapture.instance.info(
                {
                    event: "security.redaction",
                    [key]: value,
                    statusCode: 200,
                },
                "Redaction verification",
            );

            const record = appCapture.record();

            expectApplicationRedaction(record, key);

            expect(record.statusCode).toBe(200);

            expect(record.event)
                .toBe("security.redaction");

            expect(record.msg)
                .toBe("Redaction verification");

            expect(appCapture.raw())
                .not.toContain(value);
        },
    );

    it("redacts every registered sensitive key in a single record", () => {
        const capture = createCapturedLogger();

        const sensitiveFields = Object.fromEntries(
            sensitiveCases.map(
                ({ key, value }) => [key, value],
            ),
        );

        capture.instance.info(
            {
                event: "security.redaction",
                ...sensitiveFields,
                statusCode: 200,
                durationMs: 15,
            },
            "Combined redaction verification",
        );

        const record = capture.record();
        const raw = capture.raw();

        for (const { key, value } of sensitiveCases) {
            expectApplicationRedaction(record, key);

            expect(raw).not.toContain(value);
        }

        expect(record.statusCode).toBe(200);
        expect(record.durationMs).toBe(15);

        expect(record.msg)
            .toBe("Combined redaction verification");
    });

    it("preserves ordinary operational metadata", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "http.request.completed",
                requestId: "79300000-0000-4000-8000-000000000001",
                method: "GET",
                statusCode: 200,
                durationMs: 21.5,
                count: 3,
                success: true,
            },
            "Request completed",
        );

        expect(capture.record()).toMatchObject({
            event: "http.request.completed",
            requestId: "79300000-0000-4000-8000-000000000001",
            method: "GET",
            statusCode: 200,
            durationMs: 21.5,
            count: 3,
            success: true,
            msg: "Request completed",
        });

        expect(capture.raw())
            .not.toContain(REDACTED_VALUE);
    });

    it("does not mutate original input objects while redacting logs", () => {
        const capture = createCapturedLogger();

        const original = {
            event: "security.redaction",
            password: "fixture-password-not-real",
            accessToken: "fixture-access-not-real",
            refreshToken: "fixture-refresh-not-real",
            statusCode: 200,
        };

        const snapshot = { ...original };

        capture.instance.info(
            original,
            "Original input integrity verification",
        );

        expect(original).toEqual(snapshot);

        const record = capture.record();

        expectApplicationRedaction(
            record,
            "password",
        );

        expectApplicationRedaction(
            record,
            "accessToken",
        );

        expectApplicationRedaction(
            record,
            "refreshToken",
        );

        expect(record.statusCode).toBe(200);

        expect(capture.raw())
            .not.toContain(snapshot.password);

        expect(capture.raw())
            .not.toContain(snapshot.accessToken);

        expect(capture.raw())
            .not.toContain(snapshot.refreshToken);
    });
});