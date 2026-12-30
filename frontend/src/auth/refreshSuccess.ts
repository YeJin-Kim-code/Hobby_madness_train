import type {
    AxiosInstance,
    AxiosResponse,
    InternalAxiosRequestConfig
} from "axios";

import {
    getAccessToken,
    setAccessToken
} from "./accessTokenStore";

import {
    resolveRefreshQueue
} from "./refreshQueue";

export function handleRefreshSuccess(
    accessToken: string
): void {
    setAccessToken(accessToken);
    resolveRefreshQueue(accessToken);
}

export function replayAuthenticatedRequest<T>(
    client: AxiosInstance,
    config: InternalAxiosRequestConfig,
    accessToken: string
): Promise<AxiosResponse<T>> {
    if (getAccessToken() !== accessToken) {
        return Promise.reject(
            new Error("Authentication state changed.")
        );
    }

    if (config.signal?.aborted) {
        return Promise.reject(
            new Error("Request was cancelled.")
        );
    }

    config.headers.set(
        "Authorization",
        `Bearer ${accessToken}`
    );

    return client.request<T>(config);
}
