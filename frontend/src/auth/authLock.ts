const AUTH_LOCK_NAME = "hobbystamp:auth-session";

const LOCK_WAIT_TIMEOUT_MS = 15000;

export function isAuthLockSupported(): boolean {
    return (
        typeof navigator !== "undefined" &&
        typeof navigator.locks?.request === "function"
    );
}

export async function withAuthLock<T>(
    operation: () => Promise<T>
): Promise<T> {
    if (!isAuthLockSupported()) {
        throw new Error(
            "Authentication synchronization unavailable."
        );
    }

    const controller = new AbortController();

    const timer = setTimeout(() => {
        controller.abort();
    }, LOCK_WAIT_TIMEOUT_MS);

    try {
        return await navigator.locks.request(
            AUTH_LOCK_NAME,
            {
                mode: "exclusive",
                signal: controller.signal
            },
            async () => {
                clearTimeout(timer);

                return await operation();
            }
        );
    } finally {
        clearTimeout(timer);
    }
}
