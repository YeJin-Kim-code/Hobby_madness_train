import type {
    InternalAxiosRequestConfig
} from "axios";

export interface AuthRetryConfig
    extends InternalAxiosRequestConfig {
    authRetryCount?: number;
}

const MAX_AUTH_RETRIES = 1;

export function canRetryAuthRequest(
    config: AuthRetryConfig
): boolean {
    const count = config.authRetryCount ?? 0;

    return (
        Number.isSafeInteger(count) &&
        count >= 0 &&
        count < MAX_AUTH_RETRIES &&
        !config.signal?.aborted
    );
}

export function markAuthRetry(
    config: AuthRetryConfig
): void {
    if (!canRetryAuthRequest(config)) {
        throw new Error(
            "Authentication retry limit reached."
        );
    }

    config.authRetryCount =
        (config.authRetryCount ?? 0) + 1;
}
