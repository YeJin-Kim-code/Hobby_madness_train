import { AxiosHeaders } from "axios";
import type { AxiosRequestConfig } from "axios";

import {
    isValidIdempotencyKey,
} from "../utils/idempotencyKey";

export const IDEMPOTENCY_HEADER = "Idempotency-Key";

export function withIdempotencyKey(
    key: string,
    config: AxiosRequestConfig = {},
): AxiosRequestConfig {
    if (!isValidIdempotencyKey(key)) {
        throw new Error("Invalid idempotency key.");
    }

    const headers = AxiosHeaders.concat(
        config.headers as ConstructorParameters<typeof AxiosHeaders>[0],
    );

    const existing = headers.get(IDEMPOTENCY_HEADER);

    if (
        existing !== undefined &&
        existing !== key
    ) {
        throw new Error("Conflicting idempotency key.");
    }

    headers.set(IDEMPOTENCY_HEADER, key);

    return {
        ...config,
        headers,
    };
}

export function assertIdempotencyHeader(
    headers: AxiosHeaders,
): void {
    if (!headers.has(IDEMPOTENCY_HEADER)) {
        return;
    }

    const key = headers.get(IDEMPOTENCY_HEADER);

    if (!isValidIdempotencyKey(key)) {
        throw new Error("Invalid idempotency key.");
    }
}
