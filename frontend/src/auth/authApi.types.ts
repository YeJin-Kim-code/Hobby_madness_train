import type { AuthUser } from "./auth.types";

export interface LoginResponse {
    readonly message: string;
    readonly data: {
        readonly accessToken: string;
        readonly user: AuthUser;
    };
}

export interface RefreshResponse {
    readonly message: string;
    readonly data: {
        readonly accessToken: string;
    };
}

export interface LogoutResponse {
    readonly message: string;
}

export interface AuthErrorResponse {
    readonly success: false;
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
    readonly requestId?: string;
}
