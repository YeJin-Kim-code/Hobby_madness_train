import { createHash } from "node:crypto";
import { normalizeRequestData } from "./idempotency-normalize";

export interface FingerprintInput {
    method: string;
    apiScope: string;
    params: unknown;
    query: unknown;
    body: unknown;
}

export function createRequestFingerprint(
    input: FingerprintInput,
): string {
    const canonical = normalizeRequestData({
        version: 1,
        method: input.method.toUpperCase(),
        apiScope: input.apiScope,
        params: input.params,
        query: input.query,
        body: input.body,
    });

    return createHash("sha256")
        .update(canonical, "utf8")
        .digest("hex");
}
