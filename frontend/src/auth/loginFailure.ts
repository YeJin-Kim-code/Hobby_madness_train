import axios from "axios";

import { AuthSyncError } from "./authSyncPolicy";
import {
    AuthGenerationChangedError
} from "./authGeneration";

export function getLoginFailureMessage(
    error: unknown
): string {
    if (error instanceof AuthSyncError) {
        return "브라우저 인증 환경을 확인해 주세요.";
    }

    if (error instanceof AuthGenerationChangedError) {
        return "로그인 상태가 변경되었습니다. 다시 시도해 주세요.";
    }

    if (!axios.isAxiosError(error)) {
        return "로그인에 실패했습니다. 다시 시도해 주세요.";
    }

    const status = error.response?.status;

    if (status === undefined) {
        return "네트워크 연결을 확인해 주세요.";
    }

    switch (status) {
        case 400:
            return "입력 정보를 확인해 주세요.";

        case 401:
            return "이메일 또는 비밀번호가 올바르지 않습니다.";

        case 403:
            return "로그인 요청이 허용되지 않았습니다.";

        case 429:
            return "로그인 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
    }

    if (status >= 500) {
        return "서버에 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.";
    }

    return "로그인에 실패했습니다. 다시 시도해 주세요.";
}
