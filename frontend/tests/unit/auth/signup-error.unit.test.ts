import { describe, expect, it } from "vitest";

import { AxiosError, AxiosHeaders } from "axios";

import { getSignupFailureMessage } from "../../../src/utils/signup-error";

const INTERNAL_DETAIL = "Synthetic confidential SQL and credential detail";

describe("Controlled signup error messages", () => {
    it.each([
        [400,"VALIDATION_ERROR","입력 정보를 확인해 주세요."],
        [422,"VALIDATION_ERROR","입력 정보를 확인해 주세요."],
        [409,"EMAIL_ALREADY_EXISTS","이미 사용 중인 이메일입니다."],
        [409,"UNKNOWN_CONFLICT","이미 사용 중인 회원 정보입니다."],
        [429,"RATE_LIMIT_EXCEEDED","요청이 너무 많습니다."],
        [403,"FORBIDDEN","회원가입 요청을 처리할 수 없습니다."],
        [401,"UNAUTHORIZED","회원가입에 실패했습니다."],
        [404,"NOT_FOUND","회원가입에 실패했습니다."],
        [500,"INTERNAL_SERVER_ERROR","회원가입에 실패했습니다."],
        [502,"UPSTREAM_FAILURE","회원가입에 실패했습니다."],
    ] as const)(
        "maps HTTP %i and %s without exposing server messages",
        (status, code, expected) => {
            const error = new AxiosError(
                INTERNAL_DETAIL,
                "ERR_BAD_RESPONSE",
                undefined,
                undefined,
                {
                    status,
                    statusText: "Synthetic error",
                    headers: {},
                    config: {
                        headers: new AxiosHeaders(),
                    },
                    data: {
                        code,
                        message: INTERNAL_DETAIL,
                        details: INTERNAL_DETAIL,
                        stack: INTERNAL_DETAIL,
                    },
                },
            );

            const message = getSignupFailureMessage(error);

            expect(message).toBe(expected);
            expect(message).not.toContain(INTERNAL_DETAIL);
        },
    );

    it("does not disclose a network error message", () => {
        const error = new AxiosError(
            INTERNAL_DETAIL,
            "ERR_NETWORK",
        );

        expect(getSignupFailureMessage(error)).toBe(
            "회원가입에 실패했습니다.",
        );
    });

    it("does not disclose unexpected non-Axios errors", () => {
        const error = new Error(INTERNAL_DETAIL);

        expect(getSignupFailureMessage(error)).toBe(
            "알 수 없는 오류가 발생했습니다.",
        );
    });
});
