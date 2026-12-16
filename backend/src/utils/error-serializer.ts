import { ErrorCode } from "../errors/ErrorCode";

export interface SafeSerializedError {
    type: string;
    code?: string;
    statusCode?: number;
}

const allowedTypes = new Set([
    "Error",
    "TypeError",
    "RangeError",
    "SyntaxError",
    "ReferenceError",
    "AggregateError",
    "AppError",
    "QueryFailedError",
    "EntityNotFoundError",
    "TokenExpiredError",
    "JsonWebTokenError",
    "NotBeforeError",
    "AbortError",
    "TimeoutError",
    "AiProviderError",
]);

const allowedCodes = new Set<string>([
    ...Object.values(ErrorCode),
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "ENOTFOUND",
    "EPIPE",
    "ER_DUP_ENTRY",
    "ER_LOCK_DEADLOCK",
    "ER_LOCK_WAIT_TIMEOUT",
    "PROTOCOL_CONNECTION_LOST",
]);

export function serializeError(
    value: unknown,
): SafeSerializedError {
    const result: SafeSerializedError = {
        type: "UnknownError",
    };

    if (value === null || typeof value !== "object") {
        return result;
    }

    try {
        const error = value as Record<string, unknown>;

        const name = error.name;
        const constructorName =
            Object.getPrototypeOf(value)?.constructor?.name;

        if (
            typeof constructorName === "string" &&
            allowedTypes.has(constructorName) &&
            constructorName !== "Error"
        ) {
            result.type = constructorName;
        } else if (
            typeof name === "string" &&
            allowedTypes.has(name)
        ) {
            result.type = name;
        } else if (
            typeof error.type === "string" &&
            allowedTypes.has(error.type)
        ) {
            result.type = error.type;
        } else if (value instanceof Error) {
            result.type = "Error";
        }

        const code = error.code;

        if (
            typeof code === "string" &&
            allowedCodes.has(code)
        ) {
            result.code = code;
        }

        const status = error.statusCode ?? error.status;

        if (
            typeof status === "number" &&
            Number.isInteger(status) &&
            status >= 400 &&
            status <= 599
        ) {
            result.statusCode = status;
        }
    } catch {
        return { type: "UnknownError" };
    }

    return result;
}
