interface PendingRequest {
    readonly resolve: (accessToken: string) => void;
    readonly reject: (reason: unknown) => void;
}

const MAX_PENDING_REQUESTS = 100;

let pendingRequests: PendingRequest[] = [];

export function enqueueRefreshRequest(): Promise<string> {
    if (pendingRequests.length >= MAX_PENDING_REQUESTS) {
        return Promise.reject(
            new Error("Refresh queue capacity exceeded.")
        );
    }

    return new Promise<string>((resolve, reject) => {
        pendingRequests.push({
            resolve,
            reject
        });
    });
}

export function getPendingRequestCount(): number {
    return pendingRequests.length;
}

export function resolveRefreshQueue(
    accessToken: string
): void {
    const requests = pendingRequests;

    pendingRequests = [];

    for (const request of requests) {
        request.resolve(accessToken);
    }
}

export function rejectRefreshQueue(
    reason: unknown
): void {
    const requests = pendingRequests;

    pendingRequests = [];

    for (const request of requests) {
        request.reject(reason);
    }
}
