import { appendErrorRequestId } from "./requestErrorId";
import axios from "axios";
import { AiResponseValidationError } from "./aiResponseValidator";

const messages: Record<string, string> = {
    AI_DISABLED:
        "현재 AI 기능이 비활성화되어 있습니다.",
    AI_UNAVAILABLE:
        "AI 서비스를 이용할 수 없습니다.",
    AI_TIMEOUT:
        "AI 응답 시간이 초과되었습니다.",
    AI_RATE_LIMIT_EXCEEDED:
        "AI 사용량 한도에 도달했습니다.",
    AI_REQUEST_IN_PROGRESS:
        "AI 요청을 처리 중입니다.",
    AI_SOURCE_CHANGED:
        "원본 기록이 변경되었습니다.",
    AI_RESPONSE_FORMAT_INVALID:
        "AI 응답 형식이 올바르지 않습니다.",
    AI_PROVIDER_ERROR:
        "AI 서비스 오류가 발생했습니다.",
    AI_CANCELLED:
        "AI 요청이 취소되었습니다."
};

function getAiErrorMessageInternal(error: unknown): string {
    if (error instanceof AiResponseValidationError) {
        return messages.AI_RESPONSE_FORMAT_INVALID;
    }

    if (axios.isAxiosError(error)) {
        if (
            error.code === "ECONNABORTED" ||
            error.code === "ETIMEDOUT"
        ) {
            return messages.AI_TIMEOUT;
        }

        if (axios.isCancel(error)) {
            return messages.AI_CANCELLED;
        }

        const body = error.response?.data;
        const code = body?.error?.code ?? body?.code;

        if (
            typeof code === "string" &&
            Object.prototype.hasOwnProperty.call(messages, code)
        ) {
            return messages[code];
        }

        switch (error.response?.status) {
            case 401:
                return "로그인이 필요합니다.";
            case 403:
                return "AI 사용 권한이 없습니다.";
            case 404:
                return "분석할 취미 기록이 없습니다.";
            case 429:
                return messages.AI_RATE_LIMIT_EXCEEDED;
            case 504:
                return messages.AI_TIMEOUT;
        }

        if (!error.response) {
            return "네트워크 연결을 확인해 주세요.";
        }
    }

    return "AI 처리 중 오류가 발생했습니다.";
}

export function getAiErrorMessage(
    error: unknown,
): string {
    return appendErrorRequestId(
        getAiErrorMessageInternal(error),
        error,
    );
}
