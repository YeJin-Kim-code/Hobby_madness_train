import axios from "axios";

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isValidRequestId(
    value: unknown,
): value is string {
    return (
        typeof value === "string" &&
        value.length === 36 &&
        UUID_V4_PATTERN.test(value)
    );
}

export function extractErrorRequestId(
    error: unknown,
): string | undefined {
    if (!axios.isAxiosError(error) || !error.response) {
        return undefined;
    }

    const response = error.response;
    const headers = response.headers;

    const headerId =
        typeof headers?.get === "function"
            ? headers.get("x-request-id")
            : headers?.["x-request-id"] ??
                headers?.["X-Request-ID"];

    const body: unknown = response.data;

    const bodyId =
        body !== null &&
        typeof body === "object" &&
        "requestId" in body
            ? body.requestId
            : undefined;

    if (isValidRequestId(headerId)) {
        return headerId;
    }

    if (isValidRequestId(bodyId)) {
        return bodyId;
    }

    return undefined;
}

export function appendErrorRequestId(
    message: string,
    error: unknown,
): string {
    const requestId = extractErrorRequestId(error);

    if (!requestId) {
        return message;
    }

    const suffix =
        "\uC624\uB958 \uCD94\uC801 ID: " + requestId;

    if (message.includes(suffix)) {
        return message;
    }

    return message + " (" + suffix + ")";
}
