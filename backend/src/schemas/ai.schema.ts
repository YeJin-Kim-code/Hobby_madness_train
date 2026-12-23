import { z } from "zod";

import { postIdParamSchema } from "./post.schema";

// ========================================
// AI 게시글 요약 파라미터
// ========================================

export const aiSummaryParamsSchema = z.strictObject({
  postId: postIdParamSchema,
});

// ========================================
// AI 요청 Body 검증
// ========================================

// 현재 AI API는 별도의 Body를 받지 않는다.
// Body가 없거나 빈 객체인 경우만 허용한다.

export const aiEmptyBodySchema = z.strictObject({}).optional();

// ========================================
// AI 요청 Query 검증
// ========================================

// 현재 AI API는 Query Parameter를 받지 않는다.

export const aiEmptyQuerySchema = z.strictObject({});

// ========================================
// API별 요청 스키마
// ========================================

export const aiSummaryBodySchema = aiEmptyBodySchema;

export const aiAnalysisBodySchema = aiEmptyBodySchema;

// ========================================
// 검증 완료 데이터 타입
// ========================================

export type AiSummaryParams = z.infer<typeof aiSummaryParamsSchema>;

export type AiSummaryBody = z.infer<typeof aiSummaryBodySchema>;

export type AiAnalysisBody = z.infer<typeof aiAnalysisBodySchema>;
