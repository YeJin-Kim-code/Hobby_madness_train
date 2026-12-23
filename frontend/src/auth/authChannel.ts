const AUTH_CHANNEL_NAME = "hobbystamp:auth-events:v1";

export type AuthEventType =
    | "login"
    | "logout"
    | "session-invalid";

interface AuthEvent {
    readonly version: 1;
    readonly type: AuthEventType;
}

type AuthEventListener = (
    type: AuthEventType
) => void;

let channel: BroadcastChannel | null = null;

const listeners = new Set<AuthEventListener>();

export function isAuthChannelSupported(): boolean {
    return (
        typeof window !== "undefined" &&
        typeof BroadcastChannel === "function"
    );
}

function isAuthEventType(
    value: unknown
): value is AuthEventType {
    return (
        value === "login" ||
        value === "logout" ||
        value === "session-invalid"
    );
}

function isAuthEvent(
    value: unknown
): value is AuthEvent {
    if (
        typeof value !== "object" ||
        value === null
    ) {
        return false;
    }

    const event = value as Record<string, unknown>;

    return (
        Object.keys(event).length === 2 &&
        event.version === 1 &&
        isAuthEventType(event.type)
    );
}

function getChannel(): BroadcastChannel {
    if (channel !== null) {
        return channel;
    }

    if (!isAuthChannelSupported()) {
        throw new Error(
            "Authentication event channel unavailable."
        );
    }

    const nextChannel = new BroadcastChannel(
        AUTH_CHANNEL_NAME
    );

    nextChannel.onmessage = (
        message: MessageEvent<unknown>
    ) => {
        if (!isAuthEvent(message.data)) {
            return;
        }

        for (const listener of [...listeners]) {
            listener(message.data.type);
        }
    };

    channel = nextChannel;

    return channel;
}

export function publishAuthEvent(
    type: AuthEventType
): void {
    if (!isAuthEventType(type)) {
        throw new Error(
            "Invalid authentication event."
        );
    }

    const event: AuthEvent = {
        version: 1,
        type
    };

    getChannel().postMessage(event);
}

export function subscribeAuthEvents(
    listener: AuthEventListener
): () => void {
    getChannel();

    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
}

export function closeAuthChannel(): void {
    listeners.clear();

    if (channel !== null) {
        channel.close();
        channel = null;
    }
}
