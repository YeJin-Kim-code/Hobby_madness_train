import axios from "axios";

import type {
    IdempotencyOperationManager,
} from "./idempotencyOperation";

export type MutationFailureKind =
    | "NETWORK"
    | "TIMEOUT"
    | "CANCELLED"
    | "SERVER_ERROR"
    | "IN_PROGRESS"
    | "OWNERSHIP_LOST"
    | "PAYLOAD_MISMATCH"
    | "HTTP_ERROR"
    | "UNKNOWN";

export function classifyMutationFailure(
    error: unknown,
): MutationFailureKind {
    if (axios.isCancel(error)) {
        return "CANCELLED";
    }

    if (!axios.isAxiosError(error)) {
        return "UNKNOWN";
    }

    if (error.code === "ERR_CANCELED") {
        return "CANCELLED";
    }

    if (
        error.code === "ECONNABORTED" ||
        error.code === "ETIMEDOUT"
    ) {
        return "TIMEOUT";
    }

    if (!error.response) {
        return error.code === "ERR_NETWORK" || error.request
            ? "NETWORK"
            : "UNKNOWN";
    }

    const status = error.response.status;
    const data = error.response.data;

    const code =
        data?.code ??
        data?.error?.code;

    if (status === 409) {
        if (code === "IDEMPOTENCY_IN_PROGRESS") {
            return "IN_PROGRESS";
        }

        if (code === "IDEMPOTENCY_OWNERSHIP_LOST") {
            return "OWNERSHIP_LOST";
        }

        if (code === "IDEMPOTENCY_PAYLOAD_MISMATCH") {
            return "PAYLOAD_MISMATCH";
        }
    }

    if (status >= 500) {
        return "SERVER_ERROR";
    }

    return "HTTP_ERROR";
}

export async function executeMutationAttempt<T>(
    manager: IdempotencyOperationManager,
    identity: string,
    request: (key: string) => Promise<T>,
): Promise<T> {
    const existing = manager.getCurrent();
    const operation = manager.begin(identity);

    try {
        const result = await request(operation.key);

        manager.complete(operation.key);

        return result;
    } catch (error) {
        if (
            existing === null &&
            isDefinitiveMutationRejection(error)
        ) {
            manager.cancel(operation.key);
        }

        throw error;
    }
}

export function isDefinitiveMutationRejection(
    error: unknown,
): boolean {
    if (!axios.isAxiosError(error)) {
        return false;
    }

    const status = error.response?.status;
    const data = error.response?.data;
    const code = data?.code ?? data?.error?.code;

    return (
        status === 400 &&
        (
            code === "VALIDATION_ERROR" ||
            code === "INVALID_ID" ||
            code === "IDEMPOTENCY_KEY_REQUIRED" ||
            code === "IDEMPOTENCY_KEY_INVALID"
        )
    ) || (
        status === 413 &&
        code === "PAYLOAD_TOO_LARGE"
    );
}
