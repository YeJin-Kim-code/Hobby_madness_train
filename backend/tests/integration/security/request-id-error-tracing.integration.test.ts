import path from "node:path";
import { createRequire } from "node:module";

import express from "express";

import type {
    Response as HttpResponse,
} from "supertest";

import {
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    useRealTestApplication,
} from "../../helpers/real-app.helper";

import {
    createHttpTestClient,
} from "../../helpers/http-client.helper";

const loadCompiled = createRequire(
    path.resolve("package.json"),
);

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const EXTERNAL_ID =
    "79600000-0000-4000-8000-000000000001";

const SECRET =
    "fixture-internal-error-secret-not-real";

type LogRecord = Record<string, unknown>;

function createLogCapture() {
    const loggerModule = loadCompiled(
        "./dist/utils/logger.js",
    ) as typeof import("../../../src/utils/logger");

    const chunks: string[] = [];

    const capturedLogger = loggerModule.createLogger(
        {
            level: "info",
        },
        {
            write(chunk: string): void {
                chunks.push(chunk);
            },
        },
    );

    const childSpy = vi.spyOn(
        loggerModule.logger,
        "child",
    ).mockImplementation(
        capturedLogger.child.bind(capturedLogger),
    );

    function raw(): string {
        return chunks.join("");
    }

    function records(): LogRecord[] {
        return raw()
            .split("\n")
            .filter(line => line.length > 0)
            .map(line =>
                JSON.parse(line) as LogRecord,
            );
    }

    return {
        raw,
        records,
        restore() {
            childSpy.mockRestore();
        },
    };
}

type LogCapture = ReturnType<typeof createLogCapture>;

async function withLogCapture(
    callback: (
        capture: LogCapture,
    ) => Promise<void>,
): Promise<void> {
    const capture = createLogCapture();

    try {
        await callback(capture);
    } finally {
        capture.restore();
    }
}

function readResponseId(
    response: HttpResponse,
): string {
    const value: unknown =
        response.headers["x-request-id"];

    expect(typeof value).toBe("string");

    if (typeof value !== "string") {
        throw new Error("Response Request ID missing");
    }

    expect(value).toMatch(UUID_V4_PATTERN);

    return value;
}

function expectErrorResponseId(
    response: HttpResponse,
    statusCode: number,
    code?: string,
): string {
    expect(response.status).toBe(statusCode);

    const requestId = readResponseId(response);

    expect(response.body.success).toBe(false);

    expect(response.body.requestId).toBe(requestId);

    expect(response.body.data).toBeUndefined();

    if (code !== undefined) {
        expect(response.body.code).toBe(code);
    }

    return requestId;
}

function expectRequestTrace(
    capture: LogCapture,
    requestId: string,
    method: string,
    statusCode: number,
): LogRecord[] {
    const records = capture.records();

    expect(records.length).toBeGreaterThanOrEqual(2);

    for (const record of records) {
        expect(record.requestId).toBe(requestId);
    }

    const started = records.filter(
        record =>
            record.event === "http.request.started",
    );

    const completed = records.filter(
        record =>
            record.event === "http.request.completed",
    );

    expect(started).toHaveLength(1);
    expect(completed).toHaveLength(1);

    const level =
        statusCode >= 500
            ? 50
            : statusCode >= 400
                ? 40
                : 30;

    expect(started[0]).toMatchObject({
        level: 30,
        requestId,
        method,
    });

    expect(completed[0]).toMatchObject({
        level,
        requestId,
        method,
        statusCode,
    });

    const durationMs = completed[0]?.durationMs;

    expect(typeof durationMs).toBe("number");

    if (typeof durationMs !== "number") {
        throw new Error("Request duration missing");
    }

    expect(Number.isFinite(durationMs)).toBe(true);
    expect(durationMs).toBeGreaterThanOrEqual(0);

    expect(records[0]?.event)
        .toBe("http.request.started");

    expect(records[records.length - 1]?.event)
        .toBe("http.request.completed");

    expect(
        records.filter(
            record =>
                record.event === "http.request.aborted",
        ),
    ).toHaveLength(0);

    return records;
}

function expectErrorEvent(
    records: LogRecord[],
    event: string,
    fields: LogRecord,
): void {
    const matches = records.filter(
        record => record.event === event,
    );

    expect(matches).toHaveLength(1);

    expect(matches[0]).toMatchObject(fields);
}

function createControlledErrorClient() {
    const requestIdModule = loadCompiled(
        "./dist/middlewares/request-id.middleware.js",
    ) as typeof import(
        "../../../src/middlewares/request-id.middleware"
    );

    const httpLoggerModule = loadCompiled(
        "./dist/middlewares/http-logger.middleware.js",
    ) as typeof import(
        "../../../src/middlewares/http-logger.middleware"
    );

    const errorModule = loadCompiled(
        "./dist/middlewares/error.middleware.js",
    ) as typeof import(
        "../../../src/middlewares/error.middleware"
    );

    const appErrorModule = loadCompiled(
        "./dist/errors/AppError.js",
    ) as typeof import(
        "../../../src/errors/AppError"
    );

    const errorCodeModule = loadCompiled(
        "./dist/errors/ErrorCode.js",
    ) as typeof import(
        "../../../src/errors/ErrorCode"
    );

    const { AppError } = appErrorModule;
    const { ErrorCode } = errorCodeModule;

    const app = express();

    app.use(requestIdModule.requestIdMiddleware);
    app.use(httpLoggerModule.httpLoggerMiddleware);

    app.get("/fixture/forbidden", (_req, _res, next) => {
        next(
            new AppError(
                403,
                ErrorCode.FORBIDDEN,
                "Forbidden fixture",
            ),
        );
    });

    app.get("/fixture/unexpected", (_req, _res, next) => {
        const error = Object.assign(
            new Error(SECRET),
            {
                code: "ECONNRESET",
            },
        );

        next(error);
    });

    app.get("/fixture/server-error", (_req, _res, next) => {
        next(
            new AppError(
                503,
                ErrorCode.INTERNAL_SERVER_ERROR,
                SECRET,
                [
                    {
                        field: "internal",
                        message: SECRET,
                    },
                ],
            ),
        );
    });

    app.use(errorModule.errorHandler);

    return createHttpTestClient(app);
}

describe("Request ID response and error tracing integration", () => {
    const runtime = useRealTestApplication();

    it("correlates successful real HTTP responses with request logs", async () => {
        await withLogCapture(async capture => {
            const client = runtime.createClient();

            const response = await client.get(
                "/health",
                {
                    headers: {
                        "X-Request-ID": EXTERNAL_ID,
                    },
                },
            );

            expect(response.status).toBe(200);

            expect(response.body).toEqual({
                status: "ok",
            });

            const requestId = readResponseId(response);

            expect(requestId).not.toBe(EXTERNAL_ID);

            expectRequestTrace(
                capture,
                requestId,
                "GET",
                200,
            );

            expect(capture.raw())
                .not.toContain(EXTERNAL_ID);
        });
    });

    it("correlates real 404 error response headers body and logs", async () => {
        await withLogCapture(async capture => {
            const client = runtime.createClient();

            const response = await client.get(
                "/request-id-test-unknown-route",
                {
                    headers: {
                        "X-Request-ID": EXTERNAL_ID,
                    },
                },
            );

            const requestId = expectErrorResponseId(
                response,
                404,
                "ROUTE_NOT_FOUND",
            );

            expect(requestId).not.toBe(EXTERNAL_ID);

            const records = expectRequestTrace(
                capture,
                requestId,
                "GET",
                404,
            );

            expectErrorEvent(
                records,
                "http.error.expected",
                {
                    level: 30,
                    statusCode: 404,
                    errorCode: "ROUTE_NOT_FOUND",
                },
            );

            expect(capture.raw())
                .not.toContain(EXTERNAL_ID);
        });
    });

    it("preserves request correlation when malformed JSON is rejected", async () => {
        await withLogCapture(async capture => {
            const client = runtime.createClient();

            const response = await client.post(
                "/api/posts",
                {
                    body: '{"title":',
                },
            );

            const requestId = expectErrorResponseId(
                response,
                400,
                "INVALID_JSON",
            );

            expectRequestTrace(
                capture,
                requestId,
                "POST",
                400,
            );
        });
    });

    it("preserves request correlation for unsupported media types", async () => {
        await withLogCapture(async capture => {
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

            const requestId = expectErrorResponseId(
                response,
                415,
                "UNSUPPORTED_MEDIA_TYPE",
            );

            expectRequestTrace(
                capture,
                requestId,
                "POST",
                415,
            );
        });
    });

    it("correlates a real unauthenticated API response with HTTP logs", async () => {
        await withLogCapture(async capture => {
            const client = runtime.createClient();

            const response = await client.get(
                "/api/mypage",
            );

            const requestId = expectErrorResponseId(
                response,
                401,
            );

            expect([
                "UNAUTHORIZED",
                "INVALID_TOKEN",
            ]).toContain(response.body.code);

            expectRequestTrace(
                capture,
                requestId,
                "GET",
                401,
            );
        });
    });

    it("correlates forbidden responses and authorization error events", async () => {
        await withLogCapture(async capture => {
            const client =
                createControlledErrorClient();

            const response = await client.get(
                "/fixture/forbidden",
            );

            const requestId = expectErrorResponseId(
                response,
                403,
                "FORBIDDEN",
            );

            const records = expectRequestTrace(
                capture,
                requestId,
                "GET",
                403,
            );

            expectErrorEvent(
                records,
                "auth.authorization.failed",
                {
                    level: 40,
                    statusCode: 403,
                    errorCode: "FORBIDDEN",
                },
            );

            expectErrorEvent(
                records,
                "http.error.expected",
                {
                    level: 40,
                    statusCode: 403,
                    errorCode: "FORBIDDEN",
                },
            );
        });
    });

    it("correlates unexpected server errors without exposing internal details", async () => {
        await withLogCapture(async capture => {
            const client =
                createControlledErrorClient();

            const response = await client.get(
                "/fixture/unexpected",
            );

            const requestId = expectErrorResponseId(
                response,
                500,
                "INTERNAL_SERVER_ERROR",
            );

            expect(response.body.message)
                .toBe("서버 오류가 발생했습니다.");

            expect(response.body.details)
                .toBeUndefined();

            expect(response.body.stack)
                .toBeUndefined();

            const records = expectRequestTrace(
                capture,
                requestId,
                "GET",
                500,
            );

            expectErrorEvent(
                records,
                "http.error.unexpected",
                {
                    level: 50,
                    statusCode: 500,
                    errorType: "Error",
                    errorCode: "ECONNRESET",
                },
            );

            expect(JSON.stringify(response.body))
                .not.toContain(SECRET);

            expect(capture.raw())
                .not.toContain(SECRET);
        });
    });

    it("correlates explicit server errors while suppressing private error details", async () => {
        await withLogCapture(async capture => {
            const client =
                createControlledErrorClient();

            const response = await client.get(
                "/fixture/server-error",
            );

            const requestId = expectErrorResponseId(
                response,
                503,
                "INTERNAL_SERVER_ERROR",
            );

            expect(response.body.message)
                .toBe("서버 오류가 발생했습니다.");

            expect(response.body.details)
                .toBeUndefined();

            const records = expectRequestTrace(
                capture,
                requestId,
                "GET",
                503,
            );

            expectErrorEvent(
                records,
                "http.error.server",
                {
                    level: 50,
                    statusCode: 503,
                    errorType: "AppError",
                    errorCode: "INTERNAL_SERVER_ERROR",
                },
            );

            expect(JSON.stringify(response.body))
                .not.toContain(SECRET);

            expect(capture.raw())
                .not.toContain(SECRET);
        });
    });
});