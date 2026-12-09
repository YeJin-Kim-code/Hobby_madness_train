import { Router } from "express";

import {
  createHobbyRecord,
  getHobbyRecords,
  getHobbyRecordsByHobby,
  getHobbyRecordById,
  updateHobbyRecord,
  deleteHobbyRecord,
} from "../controllers/hobby-record.controller";

import { authenticate } from "../middlewares/auth.middleware";
import { validateRequest } from "../middlewares/validation.middleware";

import {
  createHobbyRecordBodySchema,
  updateHobbyRecordBodySchema,
  hobbyRecordIdParamsSchema,
  hobbyRecordHobbyIdParamsSchema,
} from "../schemas/hobby-record.schema";

const router = Router();

// 취미 기록 생성
router.post(
  "/",
  authenticate,
  validateRequest({
    body: createHobbyRecordBodySchema,
  }),
  createHobbyRecord,
);

// 전체 취미 기록 조회
router.get("/", authenticate, getHobbyRecords);

// 취미별 기록 조회
router.get(
  "/hobby/:hobbyId",
  authenticate,
  validateRequest({
    params: hobbyRecordHobbyIdParamsSchema,
  }),
  getHobbyRecordsByHobby,
);

// 취미 기록 상세 조회
router.get(
  "/:id",
  authenticate,
  validateRequest({
    params: hobbyRecordIdParamsSchema,
  }),
  getHobbyRecordById,
);

// 취미 기록 수정
router.patch(
  "/:id",
  authenticate,
  validateRequest({
    params: hobbyRecordIdParamsSchema,
    body: updateHobbyRecordBodySchema,
  }),
  updateHobbyRecord,
);

// 취미 기록 삭제
router.delete(
  "/:id",
  authenticate,
  validateRequest({
    params: hobbyRecordIdParamsSchema,
  }),
  deleteHobbyRecord,
);

export default router;
