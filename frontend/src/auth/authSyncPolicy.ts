import {
    isAuthLockSupported,
    withAuthLock
} from "./authLock";

import {
    isAuthChannelSupported
} from "./authChannel";

export class AuthSyncError extends Error {
    constructor() {
        super("Authentication synchronization failed.");

        this.name = "AuthSyncError";
    }
}

export function isAuthSyncSupported(): boolean {
    return (
        isAuthLockSupported() &&
        isAuthChannelSupported()
    );
}

export async function runSynchronizedAuth<T>(
    operation: () => Promise<T>
): Promise<T> {
    if (!isAuthSyncSupported()) {
        throw new AuthSyncError();
    }

    let operationStarted = false;

    try {
        return await withAuthLock(async () => {
            operationStarted = true;

            return await operation();
        });
    } catch (error: unknown) {
        if (!operationStarted) {
            throw new AuthSyncError();
        }

        throw error;
    }
}
