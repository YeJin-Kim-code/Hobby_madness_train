import { publishAuthEvent } from "./authChannel";
import axios from "axios";
import { AuthSyncError } from "./authSyncPolicy";

import {
    rejectRefreshQueue
} from "./refreshQueue";

import {
    setUnauthenticated
} from "./authStore";

export type RefreshFailureKind =
    | "sync-unavailable"
    | "session-invalid"
    | "network-error"
    | "server-error"
    | "request-rejected"
    | "unexpected-error";

export class RefreshFailure extends Error {
    readonly kind: RefreshFailureKind;

    constructor(kind: RefreshFailureKind) {
        super(`Authentication refresh failed: ${kind}`);

        this.name = "RefreshFailure";
        this.kind = kind;
    }
}

export function classifyRefreshFailure(
    error: unknown
): RefreshFailureKind {
    if (error instanceof AuthSyncError) {
        return "sync-unavailable";
    }

    if (!axios.isAxiosError(error)) {
        return "unexpected-error";
    }

    const status = error.response?.status;

    if (status === 401) {
        return "session-invalid";
    }

    if (status === undefined) {
        return "network-error";
    }

    if (status >= 500) {
        return "server-error";
    }

    return "request-rejected";
}

export function handleRefreshFailure(
    error: unknown
): RefreshFailure {
    const kind = classifyRefreshFailure(error);
    const failure = new RefreshFailure(kind);

    rejectRefreshQueue(failure);

    if (
        kind === "session-invalid" ||
        kind === "sync-unavailable"
    ) {
        setUnauthenticated();

        if (kind === "session-invalid") {
            try {
                publishAuthEvent("session-invalid");
            } catch {
                // Local authentication state is already cleared.
            }
        }
    }

    return failure;
}
