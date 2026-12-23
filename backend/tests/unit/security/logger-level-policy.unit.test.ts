import {
    afterEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import {
    parseLoggerConfig,
    type LogLevel,
} from "../../../src/config/logger.config";

import {
    createLogger,
} from "../../../src/utils/logger";

import {
    resolveHttpLogLevel,
} from "../../../src/middlewares/http-logger.middleware";

const allLevels: LogLevel[] = [
    "trace",
    "debug",
    "info",
    "warn",
    "error",
    "fatal",
    "silent",
];

const productionAllowed: LogLevel[] = [
    "info",
    "warn",
    "error",
    "fatal",
];

const productionBlocked: LogLevel[] = [
    "trace",
    "debug",
    "silent",
];

const defaultCases = [
    {
        name: "missing NODE_ENV",
        env: {},
        expectedEnvironment: "development",
        expectedLevel: "debug",
    },
    {
        name: "development",
        env: { NODE_ENV: "development" },
        expectedEnvironment: "development",
        expectedLevel: "debug",
    },
    {
        name: "test",
        env: { NODE_ENV: "test" },
        expectedEnvironment: "test",
        expectedLevel: "silent",
    },
    {
        name: "production",
        env: { NODE_ENV: "production" },
        expectedEnvironment: "production",
        expectedLevel: "info",
    },
];

const allowedCases = [
    ...["development", "test"].flatMap(
        environment =>
            allLevels.map(level => ({
                environment,
                level,
            })),
    ),
    ...productionAllowed.map(level => ({
        environment: "production",
        level,
    })),
];

describe("Logger environment and level policy", () => {
    it.each(defaultCases)(
        "applies the default level for $name",
        ({
            env,
            expectedEnvironment,
            expectedLevel,
        }) => {
            expect(parseLoggerConfig(env)).toEqual({
                environment: expectedEnvironment,
                level: expectedLevel,
            });
        },
    );

    it.each(allowedCases)(
        "accepts $level in $environment",
        ({ environment, level }) => {
            expect(
                parseLoggerConfig({
                    NODE_ENV: environment,
                    LOG_LEVEL: level,
                }),
            ).toEqual({
                environment,
                level,
            });
        },
    );

    it.each(productionBlocked)(
        "rejects %s in production",
        level => {
            expect(() =>
                parseLoggerConfig({
                    NODE_ENV: "production",
                    LOG_LEVEL: level,
                }),
            ).toThrow(
                "LOG_LEVEL is not permitted in production",
            );
        },
    );

    it.each([
        "",
        "staging",
        "Production",
        " production ",
    ])(
        "rejects invalid NODE_ENV %j",
        environment => {
            expect(() =>
                parseLoggerConfig({
                    NODE_ENV: environment,
                }),
            ).toThrow(
                "Invalid NODE_ENV for logger",
            );
        },
    );

    it.each([
        "",
        "verbose",
        "INFO",
        " info",
        "info ",
        "30",
        "off",
    ])(
        "rejects invalid LOG_LEVEL %j",
        level => {
            expect(() =>
                parseLoggerConfig({
                    NODE_ENV: "test",
                    LOG_LEVEL: level,
                }),
            ).toThrow("Invalid LOG_LEVEL");
        },
    );
});

function captureAllLogLevels() {
    const chunks: string[] = [];

    const instance = createLogger(
        {},
        {
            write(chunk: string): void {
                chunks.push(chunk);
            },
        },
    );

    instance.trace("Trace output");
    instance.debug("Debug output");
    instance.info("Info output");
    instance.warn("Warning output");
    instance.error("Error output");
    instance.fatal("Fatal output");

    const records = chunks
        .join("")
        .split("\n")
        .filter(line => line.length > 0)
        .map(line =>
            JSON.parse(line) as {
                level: number;
                msg: string;
            },
        );

    return {
        instance,
        records,
    };
}

const emissionCases: {
    configuredLevel: LogLevel;
    expectedLevels: number[];
    expectedMessages: string[];
}[] = [
    {
        configuredLevel: "trace",
        expectedLevels: [10, 20, 30, 40, 50, 60],
        expectedMessages: [
            "Trace output",
            "Debug output",
            "Info output",
            "Warning output",
            "Error output",
            "Fatal output",
        ],
    },
    {
        configuredLevel: "debug",
        expectedLevels: [20, 30, 40, 50, 60],
        expectedMessages: [
            "Debug output",
            "Info output",
            "Warning output",
            "Error output",
            "Fatal output",
        ],
    },
    {
        configuredLevel: "info",
        expectedLevels: [30, 40, 50, 60],
        expectedMessages: [
            "Info output",
            "Warning output",
            "Error output",
            "Fatal output",
        ],
    },
    {
        configuredLevel: "warn",
        expectedLevels: [40, 50, 60],
        expectedMessages: [
            "Warning output",
            "Error output",
            "Fatal output",
        ],
    },
    {
        configuredLevel: "error",
        expectedLevels: [50, 60],
        expectedMessages: [
            "Error output",
            "Fatal output",
        ],
    },
    {
        configuredLevel: "fatal",
        expectedLevels: [60],
        expectedMessages: [
            "Fatal output",
        ],
    },
    {
        configuredLevel: "silent",
        expectedLevels: [],
        expectedMessages: [],
    },
];

describe("Actual Pino log level filtering", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it.each(emissionCases)(
        "emits only permitted records at $configuredLevel",
        ({
            configuredLevel,
            expectedLevels,
            expectedMessages,
        }) => {
            vi.stubEnv("NODE_ENV", "test");

            vi.stubEnv(
                "LOG_LEVEL",
                configuredLevel,
            );

            const {
                instance,
                records,
            } = captureAllLogLevels();

            expect(instance.level)
                .toBe(configuredLevel);

            expect(records.map(record => record.level))
                .toEqual(expectedLevels);

            expect(records.map(record => record.msg))
                .toEqual(expectedMessages);

            expect(records)
                .toHaveLength(expectedLevels.length);
        },
    );

    it("uses info as the real default production threshold", () => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("LOG_LEVEL", undefined);

        const {
            instance,
            records,
        } = captureAllLogLevels();

        expect(instance.level).toBe("info");

        expect(records.map(record => record.level))
            .toEqual([30, 40, 50, 60]);

        expect(records.map(record => record.msg))
            .toEqual([
                "Info output",
                "Warning output",
                "Error output",
                "Fatal output",
            ]);
    });
});

const httpStatusCases: {
    statusCode: number;
    expectedLevel: "info" | "warn" | "error";
}[] = [
    { statusCode: 100, expectedLevel: "info" },
    { statusCode: 199, expectedLevel: "info" },
    { statusCode: 200, expectedLevel: "info" },
    { statusCode: 299, expectedLevel: "info" },
    { statusCode: 300, expectedLevel: "info" },
    { statusCode: 399, expectedLevel: "info" },
    { statusCode: 400, expectedLevel: "warn" },
    { statusCode: 499, expectedLevel: "warn" },
    { statusCode: 500, expectedLevel: "error" },
    { statusCode: 599, expectedLevel: "error" },
    { statusCode: 99, expectedLevel: "warn" },
    { statusCode: 600, expectedLevel: "warn" },
    { statusCode: 200.5, expectedLevel: "warn" },
    { statusCode: NaN, expectedLevel: "warn" },
    { statusCode: Infinity, expectedLevel: "warn" },
];

describe("HTTP status log level policy", () => {
    it.each(httpStatusCases)(
        "maps status $statusCode to $expectedLevel",
        ({
            statusCode,
            expectedLevel,
        }) => {
            expect(
                resolveHttpLogLevel(statusCode),
            ).toBe(expectedLevel);
        },
    );
});