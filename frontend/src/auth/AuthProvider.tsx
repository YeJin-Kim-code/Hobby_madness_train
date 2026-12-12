import {
    useMemo,
    useSyncExternalStore
} from "react";

import type { ReactNode } from "react";

import { AuthContext } from "./AuthContext";
import type { AuthContextValue } from "./AuthContext";

import {
    getAuthState,
    subscribeAuth,
    setAuthenticated,
    setUnauthenticated,
    setInitializing
} from "./authStore";

interface AuthProviderProps {
    readonly children: ReactNode;
}

export function AuthProvider({
    children
}: AuthProviderProps) {
    const state = useSyncExternalStore(
        subscribeAuth,
        getAuthState
    );

    const value = useMemo<AuthContextValue>(
        () => ({
            state,
            isAuthenticated:
                state.status === "authenticated",
            isInitializing:
                state.status === "initializing",
            setAuthenticated,
            setUnauthenticated,
            setInitializing
        }),
        [state]
    );

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
}
