import {
    BroadcastChannel as NodeBroadcastChannel,
} from "node:worker_threads";

import {
    vi,
} from "vitest";

interface TestLockOptions {
    readonly mode?: string;
    readonly signal?: AbortSignal;
}

interface TestLock {
    readonly name: string;
    readonly mode: "exclusive";
}

type TestLockCallback =
    (lock: TestLock) => unknown | Promise<unknown>;

export function installAuthBrowserSync() {
    const originalLocks =
        Object.getOwnPropertyDescriptor(
            navigator,
            "locks",
        );

    const originalChannel =
        Object.getOwnPropertyDescriptor(
            globalThis,
            "BroadcastChannel",
        );

    let channelReplaced = false;

    let tail: Promise<void> =
        Promise.resolve();

    let activeLocks = 0;
    let maxActiveLocks = 0;

    const request = vi.fn(
        async (
            name: string,
            options: TestLockOptions,
            callback: TestLockCallback,
        ): Promise<unknown> => {
            if (options.mode !== "exclusive") {
                throw new Error(
                    "Expected exclusive authentication lock.",
                );
            }

            const pending = tail.then(async () => {
                if (options.signal?.aborted) {
                    throw new DOMException(
                        "Lock request aborted",
                        "AbortError",
                    );
                }

                activeLocks += 1;

                maxActiveLocks = Math.max(
                    maxActiveLocks,
                    activeLocks,
                );

                try {
                    return await callback({
                        name,
                        mode: "exclusive",
                    });
                } finally {
                    activeLocks -= 1;
                }
            });

            tail = pending.then(
                () => undefined,
                () => undefined,
            );

            return pending;
        },
    );

    Object.defineProperty(
        navigator,
        "locks",
        {
            configurable: true,
            value: {
                request,
            },
        },
    );

    if (
        typeof globalThis.BroadcastChannel !== "function"
    ) {
        Object.defineProperty(
            globalThis,
            "BroadcastChannel",
            {
                configurable: true,
                writable: true,
                value: NodeBroadcastChannel,
            },
        );

        channelReplaced = true;
    }

    return {
        request,

        getActiveLockCount(): number {
            return activeLocks;
        },

        getMaxActiveLockCount(): number {
            return maxActiveLocks;
        },

        restore(): void {
            if (originalLocks) {
                Object.defineProperty(
                    navigator,
                    "locks",
                    originalLocks,
                );
            } else {
                Reflect.deleteProperty(
                    navigator,
                    "locks",
                );
            }

            if (channelReplaced) {
                if (originalChannel) {
                    Object.defineProperty(
                        globalThis,
                        "BroadcastChannel",
                        originalChannel,
                    );
                } else {
                    Reflect.deleteProperty(
                        globalThis,
                        "BroadcastChannel",
                    );
                }
            }
        },
    };
}