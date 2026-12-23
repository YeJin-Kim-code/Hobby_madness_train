export interface AuthUser {
    readonly id: number;
    readonly email: string;
    readonly nickname: string;
}

export type AuthStatus =
    | "initializing"
    | "authenticated"
    | "unauthenticated";

export type AuthState =
    | {
        readonly status: "initializing";
        readonly user: null;
    }
    | {
        readonly status: "authenticated";
        readonly user: AuthUser;
    }
    | {
        readonly status: "unauthenticated";
        readonly user: null;
    };
