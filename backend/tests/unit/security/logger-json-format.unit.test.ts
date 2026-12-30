import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import { createLogger } from "../../../src/utils/logger";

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
        const output = raw();

        if (output === "") {
            return [];
        }

        expect(output.endsWith("\n")).toBe(true);

        return output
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

        if (!entry) {
            throw new Error("Expected one JSON log record");
        }

        return entry;
    }

    return {
        instance,
        raw,
        records,
        single,
    };
}

describe("JSON Logger output format", () => {
    beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("LOG_LEVEL", "info");
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("emits a structured JSON object with required base fields", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "application.started",
            },
            "Application started",
        );

        const record = capture.single();

        expect(record).toMatchObject({
            level: 30,
            service: "hobbystamp-backend",
            environment: "production",
            event: "application.started",
            msg: "Application started",
        });

        expect(typeof record.timestamp).toBe("string");

        expect(record).not.toHaveProperty("time");
        expect(record).not.toHaveProperty("pid");
        expect(record).not.toHaveProperty("hostname");
    });

    it("emits a valid ISO 8601 UTC timestamp", () => {
        const capture = createCapturedLogger();

        capture.instance.info("Timestamp verification");

        const record = capture.single();
        const timestamp = record.timestamp;

        expect(typeof timestamp).toBe("string");

        if (typeof timestamp !== "string") {
            throw new Error("Timestamp must be a string");
        }

        expect(timestamp).toMatch(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        );

        const parsed = new Date(timestamp);

        expect(Number.isFinite(parsed.getTime())).toBe(true);
        expect(parsed.toISOString()).toBe(timestamp);
    });

    it("serializes log levels as numeric Pino levels", () => {
        const capture = createCapturedLogger();

        capture.instance.info("Info message");
        capture.instance.warn("Warning message");
        capture.instance.error("Error message");
        capture.instance.fatal("Fatal message");

        const records = capture.records();

        expect(records).toHaveLength(4);

        expect(records.map(record => record.level))
            .toEqual([30, 40, 50, 60]);

        expect(records.map(record => record.msg))
            .toEqual([
                "Info message",
                "Warning message",
                "Error message",
                "Fatal message",
            ]);

        for (const record of records) {
            expect(typeof record.level).toBe("number");
        }
    });

    it("preserves structured metadata without converting numeric values to strings", () => {
        const capture = createCapturedLogger();

        capture.instance.info(
            {
                event: "http.request.completed",
                method: "GET",
                statusCode: 200,
                durationMs: 12.345,
            },
            "Request completed",
        );

        expect(capture.single()).toMatchObject({
            event: "http.request.completed",
            method: "GET",
            statusCode: 200,
            durationMs: 12.345,
            msg: "Request completed",
        });
    });

    it("normalizes a message-only log to the default event", () => {
        const capture = createCapturedLogger();

        capture.instance.info("Application ready");

        expect(capture.single()).toMatchObject({
            event: "app.log",
            msg: "Application ready",
            level: 30,
        });
    });

    const invalidEvents = [
        {
            name: "missing event",
            event: undefined,
        },
        {
            name: "uppercase event",
            event: "HTTP.request",
        },
        {
            name: "event without namespace",
            event: "request",
        },
        {
            name: "event exceeding maximum length",
            event: `app.${"a".repeat(101)}`,
        },
    ];

    it.each(invalidEvents)(
        "normalizes $name to the default event",
        ({ event }) => {
            const capture = createCapturedLogger();

            const fields: Record<string, unknown> = {};

            if (event !== undefined) {
                fields.event = event;
            }

            capture.instance.info(
                fields,
                "Event validation",
            );

            expect(capture.single()).toMatchObject({
                event: "app.log",
                msg: "Event validation",
            });
        },
    );

    it("writes independent newline-delimited JSON records", () => {
        const capture = createCapturedLogger();

        for (let index = 1; index <= 3; index++) {
            capture.instance.info(
                {
                    event: "application.step",
                    step: index,
                },
                `Step ${index}`,
            );
        }

        const records = capture.records();

        expect(records).toHaveLength(3);

        expect(records.map(record => record.step))
            .toEqual([1, 2, 3]);

        expect(records.map(record => record.msg))
            .toEqual(["Step 1", "Step 2", "Step 3"]);

        expect(capture.raw().split("\n"))
            .toHaveLength(4);

        expect(
            capture.raw().split("\n").at(-1),
        ).toBe("");
    });

    it("escapes multiline messages and preserves Unicode and special characters", () => {
        const capture = createCapturedLogger();

        const message =
            '취미 활동 완료 "JSON" \\ path\nnext line\tend';

        capture.instance.info(
            {
                event: "application.message",
            },
            message,
        );

        expect(capture.single().msg).toBe(message);

        expect(capture.raw().split("\n"))
            .toHaveLength(2);

        expect(capture.raw()).toContain("\\n");
        expect(capture.raw()).toContain("\\t");
        expect(capture.raw()).toContain('\\"JSON\\"');
    });

    it("preserves child logger bindings without modifying the parent logger", () => {
        const capture = createCapturedLogger();

        const child = capture.instance.child({
            requestId: "79100000-0000-4000-8000-000000000001",
        });

        child.info(
            {
                event: "http.request.started",
                method: "GET",
            },
            "Child logger output",
        );

        capture.instance.info("Parent logger output");

        const records = capture.records();

        expect(records).toHaveLength(2);

        expect(records[0]).toMatchObject({
            service: "hobbystamp-backend",
            environment: "production",
            requestId: "79100000-0000-4000-8000-000000000001",
            event: "http.request.started",
            method: "GET",
            msg: "Child logger output",
        });

        expect(records[1]).toMatchObject({
            service: "hobbystamp-backend",
            event: "app.log",
            msg: "Parent logger output",
        });

        expect(records[1])
            .not.toHaveProperty("requestId");
    });
});