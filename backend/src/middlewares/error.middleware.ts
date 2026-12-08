import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {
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
        success: false,
        code: ErrorCode.PAYLOAD_TOO_LARGE,
        message: "요청 데이터의 크기가 너무 큽니다.",
      });

      return;
    }
  }

  // 예상하지 못한 시스템 오류
  // 민감정보 노출 방지를 위해 오류 원문 출력 금지
  console.error("[ErrorHandler] Unexpected server error");

  res.status(500).json({
    success: false,
    code: ErrorCode.INTERNAL_SERVER_ERROR,
    message: "서버 오류가 발생했습니다.",
  });
};
