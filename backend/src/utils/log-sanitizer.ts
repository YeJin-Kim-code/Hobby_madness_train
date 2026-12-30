import {
    REDACTED_VALUE,
    SENSITIVE_LOG_KEYS,
} from "../config/logger-redaction.config";

import { serializeError } from "./error-serializer";

const MAX_DEPTH = 20;
const MAX_ENTRIES = 200;
const MAX_NODES = 2000;

function normalizeKey(key: string): string {
    return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const sensitiveKeys = new Set(
    SENSITIVE_LOG_KEYS.map(normalizeKey),
);

const excludedHeaderKeys = new Set([
    "authorization",
    "proxyauthorization",
    "cookie",
    "cookies",
    "setcookie",
    "signedcookies",
]);

const excludedCredentialKeys = new Set([
    "password",
    "passwordhash",
    "newpassword",
    "currentpassword",
    "oldpassword",
    "confirmpassword",
    "passwordconfirmation",
    "hashedpassword",
    "passwd",
    "accesstoken",
    "refreshtoken",
    "token",
    "idtoken",
    "authtoken",
    "bearertoken",
    "sessiontoken",
    "resettoken",
    "passwordresettoken",
    "verificationtoken",
    "oauthaccesstoken",
    "oauthrefreshtoken",
    "apikey",
    "xapikey",
    "groqapikey",
    "jwtsecret",
    "secret",
    "clientsecret",
    "dbpassword",
    "databasepassword",
    "databaseurl",
    "privatekey",
    "awssecretaccesskey",
    "awsaccesskeyid",
    "awssessiontoken",
]);

const excludedPayloadKeys = new Set([
    "body",
    "requestbody",
    "responsebody",
    "reqbody",
    "resbody",
    "rawbody",
    "rawrequestbody",
    "rawresponsebody",
    "parsedbody",
    "jsonbody",
    "formbody",
    "payload",
    "requestpayload",
    "responsepayload",
    "rawpayload",
    "requestdata",
    "responsedata",
    "rawrequest",
    "rawresponse",
    "rawheaders",
    "rawtrailers",
]);

export function isExcludedLogKey(key: string): boolean {
    const normalized = normalizeKey(key);

    return (
        excludedHeaderKeys.has(normalized) ||
        excludedCredentialKeys.has(normalized) ||
        excludedPayloadKeys.has(normalized)
    );
}

export function isSensitiveLogKey(key: string): boolean {
    return sensitiveKeys.has(normalizeKey(key));
}

export function sanitizeLogValue(value: unknown): unknown {
    const ancestors = new WeakSet<object>();
    let nodes = 0;

    function visit(
        current: unknown,
        depth: number,
    ): unknown {
        nodes++;

        if (nodes > MAX_NODES) {
            return "[TRUNCATED]";
        }

        if (depth > MAX_DEPTH) {
            return "[MAX_DEPTH]";
        }

        if (current === null || current === undefined) {
            return current;
        }

        if (
            typeof current === "string" ||
            typeof current === "boolean"
        ) {
            return current;
        }

        if (typeof current === "number") {
            return Number.isFinite(current)
                ? current
                : null;
        }

        if (typeof current === "bigint") {
            return current.toString();
        }

        if (
            typeof current === "function" ||
            typeof current === "symbol"
        ) {
            return "[UNSUPPORTED]";
        }

        if (typeof current !== "object") {
            return "[UNSUPPORTED]";
        }

        try {
            if (current instanceof Error) {
                return serializeError(current);
            }

            if (current instanceof Date) {
                return Number.isFinite(current.getTime())
                    ? current.toISOString()
                    : null;
            }

            if (Buffer.isBuffer(current)) {
                return "[BINARY_DATA]";
            }

            if (ancestors.has(current)) {
                return "[CIRCULAR]";
            }

            ancestors.add(current);

            try {
                if (Array.isArray(current)) {
                    const result: unknown[] = [];

                    const length = Math.min(
                        current.length,
                        MAX_ENTRIES,
                    );

                    for (let index = 0; index < length; index++) {
                        const descriptor =
                            Object.getOwnPropertyDescriptor(
                                current,
                                String(index),
                            );

                        result.push(
                            descriptor && "value" in descriptor
                                ? visit(descriptor.value, depth + 1)
                                : "[UNAVAILABLE]",
                        );
                    }

                    if (current.length > MAX_ENTRIES) {
                        result.push("[TRUNCATED]");
                    }

                    return result;
                }

                const prototype =
                    Object.getPrototypeOf(current);

                if (
                    prototype !== Object.prototype &&
                    prototype !== null
                ) {
                    return "[UNSUPPORTED_OBJECT]";
                }

                const result: Record<string, unknown> =
                    Object.create(null);

                const keys = Object.keys(current);

                for (const key of keys.slice(0, MAX_ENTRIES)) {
                    if (
                        key === "__proto__" ||
                        key === "constructor" ||
                        key === "prototype"
                    ) {
                        continue;
                    }

                    if (isExcludedLogKey(key)) {
                        continue;
                    }

                    if (isSensitiveLogKey(key)) {
                        result[key] = REDACTED_VALUE;
                        continue;
                    }

                    const descriptor =
                        Object.getOwnPropertyDescriptor(
                            current,
                            key,
                        );

                    result[key] =
                        descriptor && "value" in descriptor
                            ? visit(descriptor.value, depth + 1)
                            : "[ACCESSOR_OMITTED]";
                }

                if (keys.length > MAX_ENTRIES) {
                    result._truncated = true;
                }

                return result;
            } finally {
                ancestors.delete(current);
            }
        } catch {
            return "[UNAVAILABLE]";
        }
    }

    return visit(value, 0);
}
