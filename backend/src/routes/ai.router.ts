import { Router } from "express";

import { authenticate } from "../middlewares/auth.middleware";

import { validateRequest } from "../middlewares/validation.middleware";

import * as aiController from "../controllers/ai.controller";

import {
  aiSummaryParamsSchema,
  aiSummaryBodySchema,
  aiAnalysisBodySchema,
  aiEmptyQuerySchema,
} from "../schemas/ai.schema";

const router = Router();

// ========================================
// 게시글 AI 요약
// ========================================

router.post(
  "/posts/:postId/summary",
  authenticate,
  validateRequest({
    params: aiSummaryParamsSchema,
    body: aiSummaryBodySchema,
    query: aiEmptyQuerySchema,
  }),
  aiController.summarizePost,
);

// ========================================
// 취미 유형 AI 분석
// ========================================

router.post(
  "/me/hobby-analysis",
  authenticate,
  validateRequest({
    body: aiAnalysisBodySchema,
    query: aiEmptyQuerySchema,
  }),
  aiController.analyzeHobbyType,
);

export default router;
