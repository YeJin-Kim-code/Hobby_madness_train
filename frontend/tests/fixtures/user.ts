import type {
    AuthUser,
} from "../../src/auth/auth.types";

import type {
    LoginResponse,
    RefreshResponse,
    LogoutResponse,
} from "../../src/auth/authApi.types";

import type {
    SignupResponse,
    SignupRequest,
    LoginRequest,
} from "../../src/api/auth";

import type {
    TestAuthSession,
} from "../helpers/render-with-providers";

export const FIXTURE_TIMESTAMP =
    "2026-12-01T09:00:00.000Z";

export const TEST_ACCESS_TOKEN =
    "synthetic-test-access-token";

export const TEST_REFRESHED_ACCESS_TOKEN =
    "synthetic-refreshed-access-token";

export const TEST_PASSWORD =
    "SyntheticTestPassword!123";

export function createUser(
    overrides: Partial<AuthUser> = {},
): AuthUser {
    return {
        id: 101,
        email: "hobbystamp-test@example.invalid",
        nickname: "Test Hobby User",
        ...overrides,
    };
}

export function createOtherUser(): AuthUser {
    return createUser({
        id: 102,
        email: "other-user@example.invalid",
        nickname: "Other Hobby User",
    });
}

export function createAuthenticatedSession(
    user: AuthUser = createUser(),
    accessToken = TEST_ACCESS_TOKEN,
): Extract<
    TestAuthSession,
    { status: "authenticated" }
> {
    return {
        status: "authenticated",
        user: { ...user },
        accessToken,
    };
}

export function createLoginRequest(
    user: AuthUser = createUser(),
): LoginRequest {
    return {
        email: user.email,
        password: TEST_PASSWORD,
    };
}

export function createSignupRequest(
    user: AuthUser = createUser(),
): SignupRequest {
    return {
        ...createLoginRequest(user),
        nickname: user.nickname,
    };
}

export function createLoginResponse(
    user: AuthUser = createUser(),
    accessToken = TEST_ACCESS_TOKEN,
): LoginResponse {
    return {
        message: "Login successful",
        data: {
            user: { ...user },
            accessToken,
        },
    };
}

export function createSignupResponse(
    user: AuthUser = createUser(),
): SignupResponse {
    return {
        message: "Signup successful",
        data: {
            ...user,
            createdAt: FIXTURE_TIMESTAMP,
        },
    };
}

export function createRefreshResponse(
    accessToken = TEST_REFRESHED_ACCESS_TOKEN,
): RefreshResponse {
    return {
        message: "Refresh successful",
        data: {
            accessToken,
        },
    };
}

export function createLogoutResponse(): LogoutResponse {
    return {
        message: "Logout successful",
    };
}