import type { AuthUser } from "./auth.types";

import {
    getAuthState,
    setAuthenticated
} from "./authStore";

import {
    getAuthGeneration,
    assertAuthGeneration
} from "./authGeneration";

import {
    refreshAccessToken
} from "./refreshManager";

export type FetchAuthenticatedUser = (
    accessToken: string
) => Promise<AuthUser>;

interface RestoreOperation {
    readonly generation: number;
    readonly promise: Promise<void>;
}

let restoreOperation: RestoreOperation | null = null;

export function restoreAuth(
    fetchUser: FetchAuthenticatedUser
): Promise<void> {
    if (getAuthState().status !== "initializing") {
        return Promise.reject(
            new Error("Authentication restore is not allowed.")
        );
    }

    const generation = getAuthGeneration();

    if (
        restoreOperation !== null &&
        restoreOperation.generation === generation
    ) {
        return restoreOperation.promise;
    }

    const pending = Promise.resolve()
        .then(async () => {
            assertAuthGeneration(generation);

            const accessToken = await refreshAccessToken();

            assertAuthGeneration(generation);

            const user = await fetchUser(accessToken);

            assertAuthGeneration(generation);

            if (getAuthState().status !== "initializing") {
                throw new Error(
                    "Authentication state changed."
                );
            }

            setAuthenticated(user, accessToken);
        })
        .finally(() => {
            if (restoreOperation?.promise === pending) {
                restoreOperation = null;
            }
        });

    restoreOperation = {
        generation,
        promise: pending
    };

    return pending;
}
