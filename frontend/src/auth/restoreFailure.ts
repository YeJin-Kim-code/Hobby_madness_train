import {
    getAuthGeneration,
    AuthGenerationChangedError
} from "./authGeneration";

import {
    getAuthState,
    setUnauthenticated
} from "./authStore";

import {
    classifyRefreshFailure
} from "./refreshFailure";

import type {
    RefreshFailureKind
} from "./refreshFailure";

export type RestoreFailureKind =
    | RefreshFailureKind
    | "stale-operation";

export function classifyRestoreFailure(
    error: unknown
): RestoreFailureKind {
    if (error instanceof AuthGenerationChangedError) {
        return "stale-operation";
    }

    return classifyRefreshFailure(error);
}

export function handleRestoreFailure(
    error: unknown,
    expectedGeneration: number
): RestoreFailureKind {
    if (
        getAuthGeneration() !== expectedGeneration ||
        getAuthState().status !== "initializing"
    ) {
        return "stale-operation";
    }

    const kind = classifyRestoreFailure(error);

    setUnauthenticated();

    return kind;
}

export function getRestoreFailureMessage(
    kind: RestoreFailureKind
): string | null {
    switch (kind) {
        case "stale-operation":
        case "session-invalid":
            return null;

        case "network-error":
            return "Network connection unavailable.";

        case "server-error":
            return "Authentication server unavailable.";

        case "sync-unavailable":
            return "Authentication synchronization unavailable.";

        case "request-rejected":
            return "Authentication request rejected.";

        case "unexpected-error":
            return "Authentication could not be restored.";
    }
}
