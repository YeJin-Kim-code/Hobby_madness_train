import { z } from "zod";

// JSON Body에서 전달되는 숫자 ID
export const positiveIdSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);

// URL Parameter에서 전달되는 문자열 ID
export const idParamSchema = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .transform((value) => Number(value))
  .pipe(positiveIdSchema);

// 일반 리소스 ID
export const idParamsSchema = z.strictObject({
  id: idParamSchema,
});

// 취미 ID
export const hobbyIdParamsSchema = z.strictObject({
  hobbyId: idParamSchema,
});

// 게시글 ID
export const postIdParamsSchema = z.strictObject({
  postId: idParamSchema,
});
