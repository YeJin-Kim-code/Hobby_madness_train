import { z } from "zod";

import {
  positiveIdSchema,
  idParamSchema,
  hobbyIdParamsSchema,
} from "./common/id.schema";

import {
  requiredStringSchema,
  dateOnlySchema,
  booleanSchema,
} from "./common/primitive.schema";

// 기록 제목 검증
export const recordTitleSchema = requiredStringSchema(255);

// 기록 내용 검증
export const recordContentSchema = requiredStringSchema(10000);

// 활동 날짜 검증
export const recordActivityDateSchema = dateOnlySchema.refine(
  (value) => value >= "1000-01-01",
  {
    message: "지원하지 않는 날짜 범위입니다.",
  },
);

// 기록 생성 요청 Body
export const createHobbyRecordBodySchema = z.strictObject({
  hobbyId: positiveIdSchema,
  title: recordTitleSchema,
  content: recordContentSchema,
  activityDate: recordActivityDateSchema,
  goalAchieved: booleanSchema.default(false),
});

// 기록 수정 요청 Body
export const updateHobbyRecordBodySchema = z
  .strictObject({
    title: recordTitleSchema.optional(),
    content: recordContentSchema.optional(),
    activityDate: recordActivityDateSchema.optional(),
    goalAchieved: booleanSchema.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "수정할 항목이 하나 이상 필요합니다.",
  });

// MySQL Signed INT 최대값
const MAX_RECORD_ID = 2147483647;

// 기록 ID 검증
export const recordIdParamSchema = idParamSchema.refine(
  (value) => value <= MAX_RECORD_ID,
  {
    message: "기록 ID 범위를 초과했습니다.",
  },
);

// 기록 상세 조회, 수정, 삭제 파라미터
export const hobbyRecordIdParamsSchema = z.strictObject({
  id: recordIdParamSchema,
});

// 취미별 기록 조회 파라미터
export const hobbyRecordHobbyIdParamsSchema = hobbyIdParamsSchema;

// 검증 완료된 데이터 타입
export type CreateHobbyRecordBody = z.infer<typeof createHobbyRecordBodySchema>;

export type UpdateHobbyRecordBody = z.infer<typeof updateHobbyRecordBodySchema>;

export type HobbyRecordIdParams = z.infer<typeof hobbyRecordIdParamsSchema>;

export type HobbyRecordHobbyIdParams = z.infer<
  typeof hobbyRecordHobbyIdParamsSchema
>;
