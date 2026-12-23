import { advanceAuthGeneration } from "./authGeneration";
import { rejectRefreshQueue } from "./refreshQueue";
import { AuthGenerationChangedError } from "./authGeneration";

import type { AuthState, AuthUser } from "./auth.types";

import {
    setAccessToken,
    clearAccessToken
} from "./accessTokenStore";

type Listener = () => void;

const listeners = new Set<Listener>();

let state: AuthState = Object.freeze({
    status: "initializing",
    user: null
});

function updateState(nextState: AuthState): void {
    state = Object.freeze(nextState);

    for (const listener of [...listeners]) {
        listener();
    }
}

export function getAuthState(): AuthState {
    return state;
}

export function subscribeAuth(
    listener: Listener
): () => void {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
}

export function setAuthenticated(
    user: AuthUser,
    token: string
): void {
    if (
        !user ||
        !Number.isSafeInteger(user.id) ||
        user.id < 1 ||
        user.id > 2147483647 ||
        typeof user.email !== "string" ||
        user.email.trim().length === 0 ||
        user.email.length > 254 ||
        typeof user.nickname !== "string" ||
        user.nickname.trim().length === 0 ||
        user.nickname.length > 30
    ) {
        throw new Error("Invalid authenticated user.");
    }

    const safeUser: AuthUser = Object.freeze({
        id: user.id,
        email: user.email,
        nickname: user.nickname
    });

    setAccessToken(token);
    advanceAuthGeneration();
    rejectRefreshQueue(new AuthGenerationChangedError());

    updateState({
        status: "authenticated",
        user: safeUser
    });
}

export function setUnauthenticated(): void {
    advanceAuthGeneration();
    rejectRefreshQueue(new AuthGenerationChangedError());
    clearAccessToken();

    updateState({
        status: "unauthenticated",
        user: null
    });
}

export function setInitializing(): void {
    advanceAuthGeneration();
    rejectRefreshQueue(new AuthGenerationChangedError());
    clearAccessToken();

    updateState({
        status: "initializing",
        user: null
    });
}
