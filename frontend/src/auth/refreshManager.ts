import {
    getAuthGeneration,
    assertAuthGeneration
} from "./authGeneration";

import { requestRefresh } from "./refreshApi";
import { runSynchronizedAuth } from "./authSyncPolicy";

let refreshPromise: Promise<string> | null = null;
let refreshGeneration: number | null = null;

export function isRefreshInProgress(): boolean {
    return refreshPromise !== null;
}

export function refreshAccessToken(): Promise<string> {
    const generation = getAuthGeneration();

    if (
        refreshPromise !== null &&
        refreshGeneration === generation
    ) {
        return refreshPromise;
    }

    const pending = Promise.resolve()
        .then(() => runSynchronizedAuth(async () => {
            assertAuthGeneration(generation);

            const token = await requestRefresh();

            assertAuthGeneration(generation);

            return token;
        }))
        .finally(() => {
            if (refreshPromise === pending) {
                refreshPromise = null;
                refreshGeneration = null;
            }
        });

    refreshPromise = pending;
    refreshGeneration = generation;

    return pending;
}
