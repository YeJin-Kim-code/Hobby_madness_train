import axios from "axios";

export function getSignupFailureMessage(
    error: unknown,
): string {
    if (!axios.isAxiosError(error)) {
        return "알 수 없는 오류가 발생했습니다.";
    }

    const status = error.response?.status;
    const payload: unknown = error.response?.data;

    const code =
        typeof payload === "object" &&
        payload !== null &&
        "code" in payload &&
        typeof payload.code === "string"
            ? payload.code
            : undefined;

    switch (status) {
        case 400:
        case 422:
            return "입력 정보를 확인해 주세요.";

        case 403:
            return "회원가입 요청을 처리할 수 없습니다.";

        case 409:
            if (code === "EMAIL_ALREADY_EXISTS") {
                return "이미 사용 중인 이메일입니다.";
            }

            return "이미 사용 중인 회원 정보입니다.";

        case 429:
            return "요청이 너무 많습니다.";

        default:
            return "회원가입에 실패했습니다.";
    }
}
