import {
    subscribeAuthEvents,
    isAuthChannelSupported
} from "./authChannel";

import { handleRestoreFailure } from "./restoreFailure";

import { AuthLoading } from "./AuthLoading";

import { restoreAuth } from "./restoreAuth";
import { fetchAuthUser } from "./fetchAuthUser";
import { getAuthGeneration } from "./authGeneration";

import {
    useEffect,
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

    useEffect(() => {
        function restoreCurrentSession(): void {
            if (getAuthState().status !== "initializing") {
                return;
            }

            const generation = getAuthGeneration();

            void restoreAuth(fetchAuthUser).catch(
                (error: unknown) => {
                    handleRestoreFailure(error, generation);
                }
            );
        }

        let unsubscribe: (() => void) | undefined;

        if (isAuthChannelSupported()) {
            try {
                unsubscribe = subscribeAuthEvents((type) => {
                    if (type === "login") {
                        setInitializing();
                        restoreCurrentSession();
                        return;
                    }

                    if (
                        type === "logout" ||
                        type === "session-invalid"
                    ) {
                        setUnauthenticated();
                    }
                });
            } catch {
                setUnauthenticated();
                return;
            }
        }

        restoreCurrentSession();

        return () => {
            unsubscribe?.();
        };
    }, []);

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
            {state.status === "initializing"
                ? <AuthLoading />
                : children}
        </AuthContext.Provider>
    );
}
