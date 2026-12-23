import { z } from "zod";

import { positiveIdSchema, idParamSchema } from "./common/id.schema";

import { requiredStringSchema } from "./common/primitive.schema";

// 게시글 제목 검증
export const postTitleSchema = requiredStringSchema(255);

// 게시글 내용 검증
export const postContentSchema = requiredStringSchema(10000);

// 게시글 생성 요청 Body
export const createPostBodySchema = z.strictObject({
  hobbyId: positiveIdSchema,
  title: postTitleSchema,
  content: postContentSchema,
});

// 게시글 수정 요청 Body
// 기존 PUT 방식에 따라 모든 필드를 필수로 유지한다.
export const updatePostBodySchema = createPostBodySchema;

// MySQL Signed INT 최대값
const MAX_POST_ID = 2147483647;

// 게시글 ID 검증
export const postIdParamSchema = idParamSchema.refine(
  (value) => value <= MAX_POST_ID,
  {
    message: "게시글 ID 범위를 초과했습니다.",
  },
);

// 게시글 상세 조회, 수정, 삭제 파라미터
export const postIdParamsSchema = z.strictObject({
  id: postIdParamSchema,
});

// 검증 완료된 게시글 생성 데이터 타입
export type CreatePostBody = z.infer<typeof createPostBodySchema>;

// 검증 완료된 게시글 수정 데이터 타입
export type UpdatePostBody = z.infer<typeof updatePostBodySchema>;

// 검증 완료된 게시글 파라미터 타입
export type PostIdParams = z.infer<typeof postIdParamsSchema>;
