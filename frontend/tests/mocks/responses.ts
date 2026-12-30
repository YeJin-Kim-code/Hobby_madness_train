import {
    HttpResponse,
} from "msw";

import type {
    JsonBodyType,
} from "msw";

import {
    createApiResponse,
    createErrorResponse,
    TEST_REQUEST_ID,
} from "../fixtures/api";

export function mockJson(
    body: JsonBodyType,
    status = 200,
) {
    return HttpResponse.json(
        body,
        { status },
    );
}

export function mockSuccess<T extends JsonBodyType>(
    data: T,
    message = "Request successful",
    status = 200,
) {
    return mockJson(
        createApiResponse(data, message),
        status,
    );
}

interface MockErrorOptions {
    readonly requestId?: string;
    readonly retryAfter?: number;
}

export function mockApiError(
    status: number,
    code: string,
    message: string,
    options: MockErrorOptions = {},
) {
    const requestId =
        options.requestId ?? TEST_REQUEST_ID;

    const headers = new Headers({
        "X-Request-ID": requestId,
    });

    if (options.retryAfter !== undefined) {
        headers.set(
            "Retry-After",
            String(options.retryAfter),
        );
    }

    return HttpResponse.json(
        createErrorResponse(
            code,
            message,
            requestId,
        ),
        {
            status,
            headers,
        },
    );
}

export function mockNetworkError() {
    return HttpResponse.error();
}