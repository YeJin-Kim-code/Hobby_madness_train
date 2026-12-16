import { appendErrorRequestId } from "./requestErrorId";
import axios from "axios";

import {
    classifyMutationFailure,
    isDefinitiveMutationRejection,
} from "../utils/idempotencyRetry";

import {
    MutationSubmissionError,
} from "../utils/mutationSubmission";

const localMessages: Record<string, string> = {
    SUBMISSION_IN_PROGRESS:
        "이미 요청을 처리 중입니다.",
    PENDING_OPERATION:
        "이전 요청의 결과가 확인되지 않았습니다. 기존 입력값으로 다시 시도해 주세요.",
    AUTH_STATE_CHANGED:
        "로그인 상태가 변경되었습니다. 이전 요청의 저장 결과를 확인해 주세요.",
    RETRY_WINDOW_EXPIRED:
        "안전한 재시도 시간이 지났습니다. 목록에서 기존 요청의 처리 결과를 확인해 주세요.",
};

function getMutationErrorMessageInternal(
    error: unknown,
): string {
    if (error instanceof MutationSubmissionError) {
        return localMessages[error.code] ??
            "요청 상태를 확인해 주세요.";
    }

    if (isDefinitiveMutationRejection(error)) {
        return "요청 내용을 확인해 주세요. 이전 요청이 미확인 상태라면 기존 입력값을 유지해 주세요.";
    }

    switch (classifyMutationFailure(error)) {
        case "NETWORK":
            return "네트워크 연결이 끊겼습니다. 기존 입력값으로 다시 시도해 주세요.";
        case "TIMEOUT":
            return "응답 시간이 초과되었습니다. 저장되었을 수 있으므로 기존 입력값으로 다시 시도해 주세요.";
        case "CANCELLED":
            return "요청이 취소되었습니다. 서버 처리 결과는 아직 확인되지 않았습니다.";
        case "IN_PROGRESS":
            return "이전 요청을 처리 중입니다. 잠시 후 같은 내용으로 다시 시도해 주세요.";
        case "OWNERSHIP_LOST":
            return "요청 처리 상태가 변경되었습니다. 잠시 후 같은 내용으로 다시 시도해 주세요.";
        case "PAYLOAD_MISMATCH":
            return "이전 요청과 내용이 다릅니다. 기존 요청의 처리 결과를 먼저 확인해 주세요.";
        case "SERVER_ERROR":
            return "서버 오류가 발생했습니다. 중복 저장 방지를 위해 기존 입력값으로 다시 시도해 주세요.";
    }

    if (axios.isAxiosError(error)) {
        switch (error.response?.status) {
            case 401:
                return "로그인 상태와 이전 요청의 처리 결과를 확인해 주세요.";
            case 403:
                return "요청을 수행할 권한이 없습니다.";
            case 404:
                return "대상을 찾을 수 없습니다. 이전 요청의 처리 결과를 확인해 주세요.";
            case 429:
                return "요청이 너무 많습니다. 잠시 후 같은 내용으로 다시 시도해 주세요.";
        }
    }

    return "요청 결과를 확인하지 못했습니다. 기존 입력값을 유지하고 처리 결과를 확인해 주세요.";
}

export function getMutationErrorMessage(
    error: unknown,
): string {
    return appendErrorRequestId(
        getMutationErrorMessageInternal(error),
        error,
    );
}
