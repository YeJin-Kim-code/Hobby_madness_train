import { z } from "zod";

import { requiredStringSchema } from "./common/primitive.schema";

import { idParamSchema } from "./common/id.schema";

import { postIdParamSchema } from "./post.schema";

// ========================================
// 댓글 내용 검증
// ========================================

const MAX_COMMENT_LENGTH = 300;

export const commentContentSchema = requiredStringSchema(MAX_COMMENT_LENGTH);

// ========================================
// 댓글 생성 및 수정 Body
// ========================================

export const createCommentBodySchema = z.strictObject({
  content: commentContentSchema,
});

export const updateCommentBodySchema = createCommentBodySchema;

// ========================================
// 게시글 ID 파라미터 검증
// ========================================

export const commentPostIdParamsSchema = z.strictObject({
  postId: postIdParamSchema,
});

// ========================================
// 댓글 ID 파라미터 검증
// ========================================

const MAX_COMMENT_ID = 2147483647;

export const commentIdParamSchema = idParamSchema.refine(
  (value) => value <= MAX_COMMENT_ID,
  {
    message: "댓글 ID 범위를 초과했습니다.",
  },
);

export const commentIdParamsSchema = z.strictObject({
  id: commentIdParamSchema,
});

// ========================================
// 검증 완료 데이터 타입
// ========================================

export type CreateCommentBody = z.infer<typeof createCommentBodySchema>;

export type UpdateCommentBody = z.infer<typeof updateCommentBodySchema>;

export type CommentPostIdParams = z.infer<typeof commentPostIdParamsSchema>;

export type CommentIdParams = z.infer<typeof commentIdParamsSchema>;
