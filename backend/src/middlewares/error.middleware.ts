import { serializeError as serializeUnexpectedError } from "../utils/error-serializer";
import { getRequestId, getRequestLogger } from "../utils/request-context";
import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {

    if (!res.headersSent && error instanceof AppError) {
      if (
        error.statusCode === 401 &&
        (
          error.code === ErrorCode.INVALID_TOKEN ||
          error.code === ErrorCode.UNAUTHORIZED
        ) &&
        !res.locals.authFailureLogged
      ) {
        const path = _req.originalUrl.split("?")[0];
        const isRefresh = path === "/api/auth/refresh";

        if (!isRefresh) {
          getRequestLogger().warn(
            {
              event: "auth.authentication.failed",
              statusCode: 401,
              errorCode: error.code,
            },
            "Authentication failed",
          );
        }
      }

      if (
        error.statusCode === 403 &&
        error.code === ErrorCode.FORBIDDEN &&
        !res.locals.authFailureLogged
      ) {
        const userId = (
          _req as import("./auth.middleware").AuthRequest
        ).user?.userId;

        getRequestLogger().warn(
          {
            event: "auth.authorization.failed",
            statusCode: 403,
            errorCode: ErrorCode.FORBIDDEN,
            userId:
              Number.isSafeInteger(userId) &&
              typeof userId === "number" &&
              userId > 0
                ? userId
                : undefined,
          },
          "Authorization failed",
        );
      }
    }

    if (
        !res.headersSent &&
        error instanceof AppError &&
        Number.isInteger(error.statusCode) &&
        error.statusCode >= 500 &&
        error.statusCode <= 599
    ) {
        getRequestLogger().error(
            {
                event: "http.error.server",
                statusCode: error.statusCode,
                errorType: "AppError",
                errorCode: Object.values(ErrorCode).includes(error.code)
                    ? error.code
                    : "UNKNOWN_SERVER_ERROR",
            },
            "Server application error",
        );
    }

    if (
        !res.headersSent &&
        error instanceof AppError &&
        Number.isInteger(error.statusCode) &&
        error.statusCode >= 400 &&
        error.statusCode < 500
    ) {
        const statusCode = error.statusCode;
        const level = statusCode === 404 ? "info" : "warn";

        const safeCode = Object.values(ErrorCode).includes(error.code)
            ? error.code
            : "UNKNOWN_BUSINESS_ERROR";

        getRequestLogger()[level](
            {
                event: "http.error.expected",
                statusCode,
                errorCode: safeCode,
            },
            "Expected business error",
        );
    }

  // 이미 응답이 시작된 경우 Express 기본 처리기로 전달
  if (res.headersSent) {
    next(error);
    return;
  }

  // 명시적으로 정의된 애플리케이션 오류
  if (
    error instanceof AppError &&
    Number.isInteger(error.statusCode) &&
    error.statusCode >= 400 &&
    error.statusCode <= 599
  ) {
    const isServerError = error.statusCode >= 500;

    res.status(error.statusCode).json({
            requestId: getRequestId(),
      success: false,
      code: error.code,
      message: isServerError ? "서버 오류가 발생했습니다." : error.message,
      ...(!isServerError &&
      error.code === ErrorCode.VALIDATION_ERROR &&
      error.details !== undefined
        ? { details: error.details }
        : {}),
    });

    return;
  }

  // Express JSON Body Parser 오류
  if (typeof error === "object" && error !== null) {
    if (
      "type" in error &&
      "status" in error &&
      error.type === "entity.parse.failed" &&
      error.status === 400
    ) {
      res.status(400).json({
            requestId: getRequestId(),
        success: false,
        code: ErrorCode.BAD_REQUEST,
        message: "올바른 JSON 형식으로 요청해주세요.",
      });

      return;
    }

    if (
      "type" in error &&
      "status" in error &&
      error.type === "entity.too.large" &&
      error.status === 413
    ) {
      res.status(413).json({
            requestId: getRequestId(),
        success: false,
        code: ErrorCode.PAYLOAD_TOO_LARGE,
        message: "요청 데이터의 크기가 너무 큽니다.",
      });

      return;
    }
  }

  // 예상하지 못한 시스템 오류
  // 민감정보 노출 방지를 위해 오류 원문 출력 금지

getRequestLogger().error(
        {
            event: "http.error.unexpected",
            statusCode: 500,
            errorType: serializeUnexpectedError(error).type,
            errorCode: serializeUnexpectedError(error).code,
        },
        "Unexpected request error",
    );

  res.status(500).json({
            requestId: getRequestId(),
    success: false,
    code: ErrorCode.INTERNAL_SERVER_ERROR,
    message: "서버 오류가 발생했습니다.",
  });
};
