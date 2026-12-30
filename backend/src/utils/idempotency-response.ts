import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import { idempotencyConfig } from "../config/idempotency.config";

const sensitiveKeys = new Set([
    "password",
    "passwordhash",
    "hashedpassword",
    "currentpassword",
    "newpassword",
    "confirmpassword",
    "accesstoken",
    "refreshtoken",
    "token",
    "idtoken",
    "authorization",
    "cookie",
    "cookies",
    "setcookie",
    "apikey",
    "secret",
    "clientsecret",
    "jwtsecret",
    "privatekey",
    "resetpasswordtoken",
    "passwordresettoken",
    "verificationtoken",
    "sessiontoken",
    "sessionid",
    "ownertoken",
    "credentials",
]);

function unsafeResponse(): never {
    throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "Response cannot be safely stored.",
    );
}

function inspectResponse(
    value: unknown,
    depth = 0,
): void {
    if (depth > 64) {
        return unsafeResponse();
    }

    if (value === null || typeof value !== "object") {
        return;
    }

    if (Array.isArray(value)) {
        for (const item of value) {
            inspectResponse(item, depth + 1);
        }

        return;
    }

    for (const [key, item] of Object.entries(value)) {
        const normalizedKey = key
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");

        if (sensitiveKeys.has(normalizedKey)) {
            return unsafeResponse();
        }

        inspectResponse(item, depth + 1);
    }
}

export function serializeIdempotencyResponse(
    body: unknown,
): string {
    let json: string | undefined;

    try {
        json = JSON.stringify(body);
    } catch {
        return unsafeResponse();
    }

    if (typeof json !== "string") {
        return unsafeResponse();
    }

    if (
        Buffer.byteLength(json, "utf8") >
        idempotencyConfig.maxResponseBytes
    ) {
        throw new AppError(
            500,
            ErrorCode.IDEMPOTENCY_RESPONSE_TOO_LARGE,
            "Response exceeds storage limit.",
        );
    }

    inspectResponse(JSON.parse(json));

    return json;
}
