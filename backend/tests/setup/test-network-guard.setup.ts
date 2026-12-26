export function assertSafeTestFetch(
    input: Parameters<typeof fetch>[0]
): void {
    let url: URL;

    try {
        url = new URL(
            typeof input === "string"
                ? input
                : input instanceof URL
                    ? input.href
                    : input.url
        );
    } catch {
        throw new Error("TEST_EXTERNAL_HTTP_BLOCKED");
    }

    const allowedProtocol =
        url.protocol === "http:" ||
        url.protocol === "https:";

    const allowedHost =
        url.hostname === "127.0.0.1" ||
        url.hostname === "[::1]";

    if (
        !allowedProtocol ||
        !allowedHost ||
        url.username !== "" ||
        url.password !== ""
    ) {
        throw new Error("TEST_EXTERNAL_HTTP_BLOCKED");
    }
}

export function installTestNetworkGuard(): void {
    if (process.env.NODE_ENV !== "test") {
        throw new Error("TEST_NETWORK_GUARD_REQUIRES_TEST");
    }

    const marker = Symbol.for(
        "hobbystamp.test.fetch.guard.v1"
    );

    if (Reflect.get(globalThis, marker) === true) {
        return;
    }

    const originalFetch = globalThis.fetch.bind(globalThis);

    const guardedFetch: typeof fetch = async (
        input,
        init
    ) => {
        assertSafeTestFetch(input);

        return originalFetch(input, {
            ...init,
            redirect: "error"
        });
    };

    globalThis.fetch = guardedFetch;

    Object.defineProperty(globalThis, marker, {
        configurable: true,
        value: true
    });
}

installTestNetworkGuard();
