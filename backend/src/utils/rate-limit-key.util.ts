import { createHash } from "node:crypto";
import type { Request } from "express";

import {
    normalizeClientIp,
    getClientIp,
} from "./client-ip.util";

function hashSubject(
    kind: "ip" | "user",
    value: string,
): string {
    return createHash("sha256")
        .update("hobbystamp:rate-limit:v1:")
        .update(kind)
        .update(":")
        .update(value)
        .digest("hex");
}

export function createIpRateLimitKey(
    input: unknown,
): string {
    const ip = normalizeClientIp(input);

    if (!ip) {
        throw new Error("Invalid rate limit client IP");
    }

    return hashSubject("ip", ip);
}

export function createUserRateLimitKey(
    userId: number,
): string {
    if (
        !Number.isSafeInteger(userId) ||
        userId <= 0
    ) {
        throw new Error("Invalid rate limit user ID");
    }

    return hashSubject("user", String(userId));
}

export function createRequestIpRateLimitKey(
    req: Request,
): string {
    return createIpRateLimitKey(getClientIp(req));
}
