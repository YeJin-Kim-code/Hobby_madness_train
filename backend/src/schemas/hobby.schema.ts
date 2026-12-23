import { z } from "zod";

import { idParamsSchema } from "./common/id.schema";

// 관심 취미 등록 및 해제 요청 파라미터
export const hobbyPinParamsSchema = idParamsSchema;

// 검증 완료된 취미 파라미터 타입
export type HobbyPinParams = z.infer<typeof hobbyPinParamsSchema>;
