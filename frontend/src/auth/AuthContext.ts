import { createContext } from "react";

import type {
    AuthState,
    AuthUser
} from "./auth.types";

export interface AuthContextValue {
    readonly state: AuthState;
    readonly isAuthenticated: boolean;
    readonly isInitializing: boolean;

    readonly setAuthenticated: (
        user: AuthUser,
        accessToken: string
    ) => void;

    readonly setUnauthenticated: () => void;
    readonly setInitializing: () => void;
}

export const AuthContext =
    createContext<AuthContextValue | null>(null);
