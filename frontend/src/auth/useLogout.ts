import { publishAuthEvent } from "./authChannel";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import { useAuth } from "./useAuth";
import { requestLogout } from "./logoutApi";
import {
    AuthSyncError,
    runSynchronizedAuth
} from "./authSyncPolicy";
import {
    getAuthGeneration,
    assertAuthGeneration,
    AuthGenerationChangedError
} from "./authGeneration";

let pendingLogout: Promise<void> | null = null;

export function getLogoutFailureMessage(
    error: unknown
): string {
    if (error instanceof AuthSyncError) {
        return "브라우저 인증 환경을 확인한 후 다시 시도해 주세요.";
    }

    if (error instanceof AuthGenerationChangedError) {
        return "인증 상태가 변경되었습니다. 현재 로그인 상태를 확인해 주세요.";
    }

    if (axios.isAxiosError(error)) {
        const status = error.response?.status;

        if (status === undefined) {
            return "네트워크 연결을 확인한 후 로그아웃을 다시 시도해 주세요.";
        }

        if (status >= 500) {
            return "서버에 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.";
        }

        if (status === 429) {
            return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
        }
    }

    return "로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.";
}

export function useLogout() {
    const navigate = useNavigate();
    const { setUnauthenticated } = useAuth();

    const [isLoggingOut, setIsLoggingOut] = useState(false);
    const [logoutError, setLogoutError] = useState("");

    async function handleLogout(): Promise<void> {
        if (pendingLogout !== null) {
            return;
        }

        const generation = getAuthGeneration();

        setIsLoggingOut(true);
        setLogoutError("");

        const operation = runSynchronizedAuth(async () => {
            assertAuthGeneration(generation);

            await requestLogout();

            assertAuthGeneration(generation);
            setUnauthenticated();

            try {
                publishAuthEvent("logout");
            } catch {
                // Server logout succeeded; notification failed.
            }
        });

        pendingLogout = operation;

        try {
            await operation;
            navigate("/", { replace: true });
        } catch (error: unknown) {
            setLogoutError(
                getLogoutFailureMessage(error)
            );
        } finally {
            if (pendingLogout === operation) {
                pendingLogout = null;
            }

            setIsLoggingOut(false);
        }
    }

    return {
        handleLogout,
        isLoggingOut,
        logoutError
    };
}
