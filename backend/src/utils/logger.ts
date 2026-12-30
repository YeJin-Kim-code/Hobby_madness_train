import { sanitizeLogValue } from "./log-sanitizer";
import { createLoggerRedaction } from "../config/logger-redaction.config";
import { serializeError } from "./error-serializer";
import { parseLoggerConfig } from "../config/logger.config";
import pino, {
    type Logger,
    type LoggerOptions,
    type DestinationStream,
} from "pino";

const protectedLoggers = new WeakSet<Logger>();

function protectChildBindings(instance: Logger): Logger {
    if (protectedLoggers.has(instance)) {
        return instance;
    }

    const originalChild = instance.child;

    instance.child = new Proxy(originalChild, {
        apply(target, thisArg, args) {
            const sanitized = sanitizeLogValue(args[0]);

            const safeBindings: Record<string, unknown> = {};

            if (
                sanitized !== null &&
                typeof sanitized === "object" &&
                !Array.isArray(sanitized)
            ) {
                for (const [key, value] of Object.entries(sanitized)) {
                    if (
                        key === "__proto__" ||
                        key === "constructor" ||
                        key === "prototype" ||
                        key === "hasOwnProperty"
                    ) {
                        continue;
                    }

                    Object.defineProperty(safeBindings, key, {
                        value,
                        enumerable: true,
                        configurable: true,
                        writable: true,
                    });
                }
            }

            const child = Reflect.apply(
                target,
                thisArg,
                [safeBindings, ...args.slice(1)],
            ) as Logger;

            return protectChildBindings(child);
        },
    });

    protectedLoggers.add(instance);

    return instance;
}

export function createLogger(
    options: LoggerOptions = {},
    destination?: DestinationStream,
): Logger {
    const settings = parseLoggerConfig();

    const config: LoggerOptions = {
        level: settings.level,
        base: {
            service: "hobbystamp-backend",
            environment: settings.environment,
        },
        messageKey: "msg",
        redact: createLoggerRedaction(),
        serializers: {
            err: serializeError,
            error: serializeError,
        },
        timestamp: () =>
            `,"timestamp":"${new Date().toISOString()}"`,
        hooks: {
            logMethod(args, method) {
                const first = args[0];

                if (
                    first !== null &&
                    typeof first === "object" &&
                    !(first instanceof Error) &&
                    !Array.isArray(first)
                ) {
                    const sanitized = sanitizeLogValue(first);

                    const fields: Record<string, unknown> =
                        sanitized !== null &&
                        typeof sanitized === "object" &&
                        !Array.isArray(sanitized)
                            ? sanitized as Record<string, unknown>
                            : {};

                    const event = fields.event;

                    fields.event =
                        typeof event === "string" &&
                        event.length <= 100 &&
                        /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(event)
                            ? event
                            : "app.log";

                    if ("err" in fields) {
                        fields.err = serializeError(fields.err);
                    }

                    if ("error" in fields) {
                        fields.error = serializeError(fields.error);
                    }

                    if (
                        ("err" in fields || "error" in fields) &&
                        args.length === 1
                    ) {
                        delete fields.msg;
                        args.push("Operation failed");
                    }

                    args[0] = fields;
                } else if (first instanceof Error) {
                    args[0] = {
                        event: "app.log",
                        err: serializeError(first),
                    };

                    if (args.length === 1) {
                        args.push("Operation failed");
                    }
                } else {
                    args.unshift({ event: "app.log" });
                }

                return method.apply(this, args);
            },
        },
        formatters: {
            level(label, number) {
                return { level: number };
            },
        },
        ...options,
    };

    if (destination) {
        return protectChildBindings(pino(config, destination));
    }

    if (settings.environment === "development") {
        const pretty = require("pino-pretty");

        return protectChildBindings(pino(
            config,
            pretty({
                colorize: Boolean(process.stdout.isTTY),
                translateTime: "SYS:HH:MM:ss.l",
                timestampKey: "timestamp",
                singleLine: true,
                destination: 1,
                sync: true,
            }),
        ));
    }

    return protectChildBindings(pino(config));
}

export const logger = createLogger();
