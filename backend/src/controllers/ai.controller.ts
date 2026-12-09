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

    const summary = await aiService.summarizePost(params.postId);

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

  if (!(error instanceof Error)) {
    return error;
  }

  switch (error.message) {
    case "POST_NOT_FOUND":
      return new AppError(
        404,
        ErrorCode.POST_NOT_FOUND,
        "게시글을 찾을 수 없습니다.",
      );

    case "HOBBY_RECORD_NOT_FOUND":
      return new AppError(
        404,
        ErrorCode.HOBBY_RECORD_NOT_FOUND,
        "분석할 취미 기록이 없습니다.",
      );

    case "AI_SUMMARY_FAILED":
      return new AppError(
        502,
        ErrorCode.AI_SUMMARY_FAILED,
        "AI 요약 생성에 실패했습니다.",
      );

    case "AI_ANALYSIS_FAILED":
      return new AppError(
        502,
        ErrorCode.AI_ANALYSIS_FAILED,
        "AI 취미 분석에 실패했습니다.",
      );

    case "AI_RESPONSE_FORMAT_INVALID":
      return new AppError(
        502,
        ErrorCode.AI_RESPONSE_FORMAT_INVALID,
        "AI 응답 형식이 올바르지 않습니다.",
      );

    default:
      return error;
  }
}
