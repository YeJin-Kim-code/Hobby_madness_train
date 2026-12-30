import { assertIdempotencyHeader } from "./idempotencyConfig";
import {
    getAuthGeneration,
    assertAuthGeneration
} from "../auth/authGeneration";

import axios from "axios";

import { getAccessToken } from "../auth/accessTokenStore";
import { getAuthState } from "../auth/authStore";

import { refreshAccessToken } from "../auth/refreshManager";

import {
    enqueueRefreshRequest
} from "../auth/refreshQueue";

import {
    handleRefreshSuccess,
    replayAuthenticatedRequest
} from "../auth/refreshSuccess";

import {
    handleRefreshFailure
} from "../auth/refreshFailure";

import {
    canRetryAuthRequest,
    markAuthRetry
} from "../auth/refreshRetry";

import type {
    AuthRetryConfig
} from "../auth/refreshRetry";

const api = axios.create({
    withCredentials: true,
    baseURL: import.meta.env.VITE_API_URL,
    headers: {
        "Content-Type": "application/json"
    }
});

let refreshCycle: Promise<void> | null = null;
let cycleGeneration: number | null = null;

function isAuthEndpoint(url: string): boolean {
    const path = url
        .split(/[?#]/)[0]
        ?.replace(/\/+$/, "") ?? "";

    return /(?:^|\/)auth\/(?:login|signup|refresh|logout)$/i
        .test(path);
}

api.interceptors.request.use(
    (config) => {
        assertIdempotencyHeader(config.headers);
        const token = getAccessToken();

        if (token) {
            config.headers.set(
                "Authorization",
                `Bearer ${token}`
            );
        } else {
            config.headers.delete("Authorization");
        }

        return config;
    },
    (error) => Promise.reject(error)
);

function startRefreshCycle(): void {
    const generation = getAuthGeneration();

    if (
        refreshCycle !== null &&
        cycleGeneration === generation
    ) {
        return;
    }

    const cycle = refreshAccessToken()
        .then((token) => {
            assertAuthGeneration(generation);
            handleRefreshSuccess(token);
        })
        .catch((error: unknown) => {
            if (getAuthGeneration() === generation) {
                handleRefreshFailure(error);
            }
        })
        .finally(() => {
            if (refreshCycle === cycle) {
                refreshCycle = null;
                cycleGeneration = null;
            }
        });

    refreshCycle = cycle;
    cycleGeneration = generation;
}

api.interceptors.response.use(
    (response) => response,

    async (error: unknown) => {
        if (
            !axios.isAxiosError(error) ||
            error.response?.status !== 401 ||
            !error.config
        ) {
            throw error;
        }

        const config: AuthRetryConfig = error.config;

        if (
            isAuthEndpoint(config.url ?? "") ||
            !canRetryAuthRequest(config) ||
            getAuthState().status !== "authenticated" ||
            !getAccessToken()
        ) {
            throw error;
        }

        markAuthRetry(config);

        const generation = getAuthGeneration();
        const pendingToken = enqueueRefreshRequest();

        startRefreshCycle();

        const token = await pendingToken;

        assertAuthGeneration(generation);

        return replayAuthenticatedRequest(
            api,
            config,
            token
        );
    }
);

;

export default api;
