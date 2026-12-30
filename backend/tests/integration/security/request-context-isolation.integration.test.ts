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
    "79700000-0000-4000-8000-000000000001";

const FAILURE_MESSAGE =
    "fixture-context-failure-not-real";

type LogRecord = Record<string, unknown>;

function loadContext() {
    return loadCompiled(
        "./dist/utils/request-context.js",
    ) as typeof import(
        "../../../src/utils/request-context"
    );
}

function loadLogger() {
    return loadCompiled(
        "./dist/utils/logger.js",
    ) as typeof import(
        "../../../src/utils/logger"
    );
}

function createLogCapture() {
    const loggerModule = loadLogger();

    const chunks: string[] = [];

    const capturedLogger = loggerModule.createLogger(
        { level: "info" },
        {
            write(chunk: string): void {
                chunks.push(chunk);
            },
        },
    );

    const spy = vi.spyOn(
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
            spy.mockRestore();
        },
    };
}

type LogCapture = ReturnType<typeof createLogCapture>;

async function withCapture(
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

function readRequestId(
    response: HttpResponse,
): string {
    const value: unknown =
        response.headers["x-request-id"];

    expect(typeof value).toBe("string");

    if (typeof value !== "string") {
        throw new Error("Missing response Request ID");
    }

    expect(value).toMatch(UUID_V4_PATTERN);

    return value;
}

function nextTurn(): Promise<void> {
    return new Promise(resolve => {
        setImmediate(resolve);
    });
}

function createBarrier(expected: number) {
    let arrived = 0;

    let release: () => void = () => {
        throw new Error("Barrier not initialized");
    };

    const ready = new Promise<void>(resolve => {
        release = resolve;
    });

    return {
        async wait(): Promise<void> {
            arrived++;

            if (arrived === expected) {
                release();
            }

            let timer:
                ReturnType<typeof setTimeout> | undefined;

            try {
                await Promise.race([
                    ready,
                    new Promise<never>((_resolve, reject) => {
                        timer = setTimeout(() => {
                            reject(
                                new Error(
                                    "Concurrent request barrier timeout",
                                ),
                            );
                        }, 4000);
                    }),
                ]);
            } finally {
                if (timer !== undefined) {
                    clearTimeout(timer);
                }
            }
        },

        arrived() {
            return arrived;
        },
    };
}

function createParallelClient(
    expectedRequests: number,
    mixedFailures: boolean,
) {
    const context = loadContext();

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

    const barrier = createBarrier(expectedRequests);

    const app = express();

    app.use(requestIdModule.requestIdMiddleware);

    app.use(httpLoggerModule.httpLoggerMiddleware);

    app.get(
        "/fixture/context/:index",
        async (req, res, next): Promise<void> => {
            const caseIndex = Number(req.params.index);

            try {
                const beforeId = context.getRequestId();

                const beforeLogger =
                    context.getRequestLogger();

                beforeLogger.info(
                    {
                        event: "test.context.before",
                        caseIndex,
                        sameLogger:
                            beforeLogger === req.logger,
                    },
                    "Context before async operation",
                );

                await barrier.wait();

                await nextTurn();
                await Promise.resolve();
                await nextTurn();

                const afterId = context.getRequestId();

                const afterLogger =
                    context.getRequestLogger();

                afterLogger.info(
                    {
                        event: "test.context.after",
                        caseIndex,
                        sameLogger:
                            afterLogger === req.logger,
                        contextStable:
                            beforeId === afterId &&
                            afterId === req.requestId,
                    },
                    "Context after async operation",
                );

                if (
                    mixedFailures &&
                    caseIndex % 2 === 1
                ) {
                    throw new Error(FAILURE_MESSAGE);
                }

                res.status(200).json({
                    success: true,
                    caseIndex,
                    requestId: req.requestId,
                    beforeId,
                    afterId,
                    contextStable:
                        beforeId === afterId &&
                        afterId === req.requestId,
                });
            } catch (error) {
                next(error);
            }
        },
    );

    app.use(errorModule.errorHandler);

    return {
        client: createHttpTestClient(app),
        barrier,
    };
}

function expectGroupedTrace(
    records: LogRecord[],
    requestId: string,
    statusCode: number,
): LogRecord[] {
    const group = records.filter(
        record => record.requestId === requestId,
    );

    const started = group.filter(
        record =>
            record.event === "http.request.started",
    );

    const completed = group.filter(
        record =>
            record.event === "http.request.completed",
    );

    expect(started).toHaveLength(1);
    expect(completed).toHaveLength(1);

    expect(started[0]).toMatchObject({
        requestId,
        level: 30,
        method: "GET",
    });

    expect(completed[0]).toMatchObject({
        requestId,
        statusCode,
        level:
            statusCode >= 500
                ? 50
                : statusCode >= 400
                    ? 40
                    : 30,
    });

    expect(group[0]?.event)
        .toBe("http.request.started");

    expect(group[group.length - 1]?.event)
        .toBe("http.request.completed");

    return group;
}

function expectNoUnassignedRecords(
    records: LogRecord[],
    responseIds: string[],
): void {
    expect(new Set(responseIds).size)
        .toBe(responseIds.length);

    expect(responseIds).not.toContain(EXTERNAL_ID);

    for (const record of records) {
        expect(responseIds)
            .toContain(record.requestId);
    }
}

async function verifyParallelRequests(
    expectedRequests: number,
    mixedFailures: boolean,
    capture: LogCapture,
): Promise<void> {
    const { client, barrier } =
        createParallelClient(
            expectedRequests,
            mixedFailures,
        );

    const indices = Array.from(
        { length: expectedRequests },
        (_value, index) => index,
    );

    const responses = await Promise.all(
        indices.map(index =>
            client.get(
                `/fixture/context/${index}`,
                {
                    headers: {
                        "X-Request-ID": EXTERNAL_ID,
                    },
                },
            ),
        ),
    );

    expect(barrier.arrived()).toBe(expectedRequests);

    expect(responses).toHaveLength(expectedRequests);

    const responseIds = responses.map(
        readRequestId,
    );

    const records = capture.records();

    expectNoUnassignedRecords(
        records,
        responseIds,
    );

    for (const [index, response] of responses.entries()) {
        const requestId = readRequestId(response);

        const failed =
            mixedFailures && index % 2 === 1;

        const expectedStatus = failed ? 500 : 200;

        expect(response.status)
            .toBe(expectedStatus);

        expect(response.body.requestId)
            .toBe(requestId);

        const group = expectGroupedTrace(
            records,
            requestId,
            expectedStatus,
        );

        const beforeLogs = group.filter(
            record =>
                record.event === "test.context.before",
        );

        const afterLogs = group.filter(
            record =>
                record.event === "test.context.after",
        );

        expect(beforeLogs).toHaveLength(1);
        expect(afterLogs).toHaveLength(1);

        expect(beforeLogs[0]).toMatchObject({
            caseIndex: index,
            sameLogger: true,
            requestId,
        });

        expect(afterLogs[0]).toMatchObject({
            caseIndex: index,
            sameLogger: true,
            contextStable: true,
            requestId,
        });

        expect(
            group.filter(
                record =>
                    record.caseIndex !== undefined &&
                    record.caseIndex !== index,
            ),
        ).toHaveLength(0);

        if (failed) {
            expect(response.body.success).toBe(false);

            expect(response.body.code)
                .toBe("INTERNAL_SERVER_ERROR");

            const errorLogs = group.filter(
                record =>
                    record.event === "http.error.unexpected",
            );

            expect(errorLogs).toHaveLength(1);

            expect(errorLogs[0]).toMatchObject({
                level: 50,
                requestId,
                statusCode: 500,
            });
        } else {
            expect(response.body).toMatchObject({
                success: true,
                caseIndex: index,
                requestId,
                beforeId: requestId,
                afterId: requestId,
                contextStable: true,
            });

            expect(
                group.filter(
                    record =>
                        record.event ===
                            "http.error.unexpected",
                ),
            ).toHaveLength(0);
        }
    }

    const beforeEvents = records.filter(
        record =>
            record.event === "test.context.before",
    );

    const afterEvents = records.filter(
        record =>
            record.event === "test.context.after",
    );

    expect(beforeEvents).toHaveLength(expectedRequests);
    expect(afterEvents).toHaveLength(expectedRequests);

    const firstAfter = records.findIndex(
        record =>
            record.event === "test.context.after",
    );

    const allBeforeFirstContinuation =
        records.slice(0, firstAfter).filter(
            record =>
                record.event === "test.context.before",
        );

    expect(firstAfter).toBeGreaterThanOrEqual(0);

    expect(allBeforeFirstContinuation)
        .toHaveLength(expectedRequests);

    expect(capture.raw())
        .not.toContain(EXTERNAL_ID);

    expect(capture.raw())
        .not.toContain(FAILURE_MESSAGE);

    expect(loadContext().getRequestContext())
        .toBeUndefined();
}

describe("Concurrent request context isolation", () => {
    const runtime = useRealTestApplication();

    it("isolates eight overlapping successful HTTP request contexts", async () => {
        await withCapture(async capture => {
            await verifyParallelRequests(
                8,
                false,
                capture,
            );
        });
    });

    it("isolates successful and failed requests during the same asynchronous overlap", async () => {
        await withCapture(async capture => {
            await verifyParallelRequests(
                6,
                true,
                capture,
            );
        });
    });

    it("isolates logs from six parallel requests to the real compiled application", async () => {
        await withCapture(async capture => {
            const client = runtime.createClient();

            const responses = await Promise.all(
                Array.from(
                    { length: 6 },
                    (_value, index) =>
                        client.get(
                            index % 2 === 0
                                ? "/health"
                                : `/context-unknown-${index}`,
                            {
                                headers: {
                                    "X-Request-ID":
                                        EXTERNAL_ID,
                                },
                            },
                        ),
                ),
            );

            const responseIds = responses.map(
                readRequestId,
            );

            const records = capture.records();

            expectNoUnassignedRecords(
                records,
                responseIds,
            );

            for (
                const [index, response]
                of responses.entries()
            ) {
                const requestId =
                    readRequestId(response);

                const status =
                    index % 2 === 0 ? 200 : 404;

                expect(response.status).toBe(status);

                const group = expectGroupedTrace(
                    records,
                    requestId,
                    status,
                );

                if (status === 404) {
                    expect(response.body.requestId)
                        .toBe(requestId);

                    const errors = group.filter(
                        record =>
                            record.event ===
                                "http.error.expected",
                    );

                    expect(errors).toHaveLength(1);

                    expect(errors[0]).toMatchObject({
                        statusCode: 404,
                        errorCode: "ROUTE_NOT_FOUND",
                        requestId,
                    });
                }
            }

            expect(capture.raw())
                .not.toContain(EXTERNAL_ID);

            expect(loadContext().getRequestContext())
                .toBeUndefined();
        });
    });

    it("restores outer AsyncLocalStorage context when a nested context finishes", async () => {
        const context = loadContext();
        const loggerModule = loadLogger();

        const outerId =
            "79700000-0000-4000-8000-000000000010";

        const innerId =
            "79700000-0000-4000-8000-000000000011";

        const outerLogger =
            loggerModule.logger.child({
                requestId: outerId,
            });

        const innerLogger =
            loggerModule.logger.child({
                requestId: innerId,
            });

        expect(context.getRequestContext())
            .toBeUndefined();

        await context.runWithRequestContext(
            {
                requestId: outerId,
                logger: outerLogger,
            },
            async () => {
                expect(context.getRequestId())
                    .toBe(outerId);

                expect(context.getRequestLogger())
                    .toBe(outerLogger);

                expect(
                    Object.isFrozen(
                        context.getRequestContext(),
                    ),
                ).toBe(true);

                await context.runWithRequestContext(
                    {
                        requestId: innerId,
                        logger: innerLogger,
                    },
                    async () => {
                        await nextTurn();

                        expect(context.getRequestId())
                            .toBe(innerId);

                        expect(context.getRequestLogger())
                            .toBe(innerLogger);
                    },
                );

                await nextTurn();

                expect(context.getRequestId())
                    .toBe(outerId);

                expect(context.getRequestLogger())
                    .toBe(outerLogger);
            },
        );

        expect(context.getRequestContext())
            .toBeUndefined();

        expect(context.getRequestId())
            .toBeUndefined();

        expect(context.getRequestLogger())
            .toBe(loggerModule.logger);
    });

    it("does not leak rejected asynchronous contexts into independent tasks or later work", async () => {
        const context = loadContext();
        const loggerModule = loadLogger();

        const firstId =
            "79700000-0000-4000-8000-000000000020";

        const secondId =
            "79700000-0000-4000-8000-000000000021";

        const firstLogger =
            loggerModule.logger.child({
                requestId: firstId,
            });

        const secondLogger =
            loggerModule.logger.child({
                requestId: secondId,
            });

        const barrier = createBarrier(2);

        const result = await Promise.allSettled([
            context.runWithRequestContext(
                {
                    requestId: firstId,
                    logger: firstLogger,
                },
                async () => {
                    await barrier.wait();
                    await nextTurn();

                    expect(context.getRequestId())
                        .toBe(firstId);

                    expect(context.getRequestLogger())
                        .toBe(firstLogger);

                    throw new Error(
                        "Expected fixture rejection",
                    );
                },
            ),
            context.runWithRequestContext(
                {
                    requestId: secondId,
                    logger: secondLogger,
                },
                async () => {
                    await barrier.wait();
                    await nextTurn();
                    await nextTurn();

                    expect(context.getRequestId())
                        .toBe(secondId);

                    expect(context.getRequestLogger())
                        .toBe(secondLogger);

                    return secondId;
                },
            ),
        ]);

        expect(barrier.arrived()).toBe(2);

        expect(result[0]).toMatchObject({
            status: "rejected",
            reason: {
                message: "Expected fixture rejection",
            },
        });

        expect(result[1]).toEqual({
            status: "fulfilled",
            value: secondId,
        });

        await nextTurn();

        expect(context.getRequestContext())
            .toBeUndefined();

        expect(context.getRequestId())
            .toBeUndefined();

        expect(context.getRequestLogger())
            .toBe(loggerModule.logger);
    });
});