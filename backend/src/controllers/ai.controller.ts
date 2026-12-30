import { AiProviderError } from "../services/ai-provider.error";
import { AiExecutionError } from "../services/ai-execution-coordinator";
import { AiSummaryCacheError } from "../services/ai-post-summary-cache.service";
import { AiAnalysisCacheError } from "../services/ai-hobby-analysis-cache.service";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type { Response, NextFunction } from "express";

import type { AuthRequest } from "../middlewares/auth.middleware";

import type { AiSummaryParams } from "../schemas/ai.schema";

import * as aiService from "../services/ai.service";

// ========================================
// 검증 완료 데이터 확인
// ========================================

function requireValidated<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new AppError(
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      "서버 오류가 발생했습니다.",
    );
  }

  return value;
}

// ========================================
// 게시글 AI 요약
// ========================================

export const summarizePost = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as AiSummaryParams | undefined,
    );

    const summary = await aiService.summarizePost(req.user.userId, params.postId);

    return res.status(200).json({
      message: "AI 게시글 요약 성공",
      data: {
        summary,
      },
    });
  } catch (error) {
    next(normalizeAiError(error));
  }
};

// ========================================
// 취미 유형 AI 분석
// ========================================

export const analyzeHobbyType = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const result = await aiService.analyzeHobbyType(req.user.userId);

    return res.status(200).json({
      message: "AI 취미 유형 분석 성공",
      data: result,
    });
  } catch (error) {
    next(normalizeAiError(error));
  }
};

// ========================================
// 기존 AI Service 오류 호환 처리
// ========================================

function normalizeAiError(error: unknown): unknown {
  if (error instanceof AppError) {
    return error;
  }

  if (
    !(error instanceof AiProviderError) &&
    !(error instanceof AiExecutionError) &&
    !(error instanceof AiSummaryCacheError) &&
    !(error instanceof AiAnalysisCacheError)
  ) {
    return error;
  }

  switch (error.code) {

    case "AI_DISABLED":
      return new AppError(
        503,
        ErrorCode.AI_DISABLED,
        "AI feature is disabled.",
      );

    case "AI_UNAVAILABLE":
      return new AppError(
        503,
        ErrorCode.AI_UNAVAILABLE,
        "AI service is unavailable.",
      );

    case "AI_BUSY":
      return new AppError(
        503,
        ErrorCode.AI_BUSY,
        "AI service is busy.",
      );

    case "AI_REQUEST_IN_PROGRESS":
      return new AppError(
        409,
        ErrorCode.AI_REQUEST_IN_PROGRESS,
        "An AI request is already in progress.",
      );

    case "AI_SOURCE_CHANGED":
      return new AppError(
        409,
        ErrorCode.AI_SOURCE_CHANGED,
        "Source data has changed. Please try again.",
      );

    case "AI_RATE_LIMIT_EXCEEDED":
      return new AppError(
        429,
        ErrorCode.AI_RATE_LIMIT_EXCEEDED,
        "Daily AI request limit exceeded.",
      );

    case "AI_TIMEOUT":
      return new AppError(
        504,
        ErrorCode.AI_TIMEOUT,
        "AI request timed out.",
      );

    case "AI_PROVIDER_ERROR":
      return new AppError(
        502,
        ErrorCode.AI_PROVIDER_ERROR,
        "AI provider request failed.",
      );

    case "AI_RESPONSE_FORMAT_INVALID":
      return new AppError(
        502,
        ErrorCode.AI_RESPONSE_FORMAT_INVALID,
        "AI provider response is invalid.",
      );

    case "AI_CANCELLED":
      return new AppError(
        503,
        ErrorCode.AI_CANCELLED,
        "AI request was cancelled.",
      );

    case "AI_LOCK_CLEANUP_FAILED":
      return new AppError(
        503,
        ErrorCode.AI_LOCK_CLEANUP_FAILED,
        "AI service is temporarily unavailable.",
      );

    case "POST_NOT_FOUND":
      return new AppError(
        404,
        ErrorCode.POST_NOT_FOUND,
        "Post not found.",
      );

    case "HOBBY_RECORD_NOT_FOUND":
      return new AppError(
        404,
        ErrorCode.HOBBY_RECORD_NOT_FOUND,
        "No hobby records available for analysis.",
      );

    default:
      return error;
  }
}
