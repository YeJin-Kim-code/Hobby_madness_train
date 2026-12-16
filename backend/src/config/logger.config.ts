export const LOG_LEVELS = [
    "trace",
    "debug",
    "info",
    "warn",
    "error",
    "fatal",
    "silent",
] as const;

export type LogLevel = typeof LOG_LEVELS[number];

export type LoggerEnvironment =
    | "development"
    | "test"
    | "production";

export interface LoggerConfig {
    environment: LoggerEnvironment;
    level: LogLevel;
}

const defaults: Record<LoggerEnvironment, LogLevel> = {
    development: "debug",
    test: "silent",
    production: "info",
};

const productionLevels: readonly LogLevel[] = [
    "info",
    "warn",
    "error",
    "fatal",
];

export function parseLoggerConfig(
    env: NodeJS.ProcessEnv = process.env,
): LoggerConfig {
    const environment = env.NODE_ENV ?? "development";

    if (
        environment !== "development" &&
        environment !== "test" &&
        environment !== "production"
    ) {
        throw new Error("Invalid NODE_ENV for logger");
    }

    const level = env.LOG_LEVEL ?? defaults[environment];

    if (!LOG_LEVELS.includes(level as LogLevel)) {
        throw new Error("Invalid LOG_LEVEL");
    }

    if (
        environment === "production" &&
        !productionLevels.includes(level as LogLevel)
    ) {
        throw new Error(
            "LOG_LEVEL is not permitted in production",
        );
    }

    return {
        environment,
        level: level as LogLevel,
    };
}
