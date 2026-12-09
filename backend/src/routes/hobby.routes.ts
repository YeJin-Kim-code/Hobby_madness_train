import { Router } from "express";

import {
  getHobbies,
  pinHobby,
  unpinHobby,
} from "../controllers/hobby.controller";

import { authenticate } from "../middlewares/auth.middleware";

import { validateRequest } from "../middlewares/validation.middleware";

import { hobbyPinParamsSchema } from "../schemas/hobby.schema";

const router = Router();

/*
 * 취미 기능은 현재 로그인한 사용자 정보를 사용하므로
 * JWT 인증 미들웨어를 적용한다.
 */

router.get("/", authenticate, getHobbies);

// 관심 취미 등록
router.post(
  "/:id/pin",
  authenticate,
  validateRequest({
    params: hobbyPinParamsSchema,
  }),
  pinHobby,
);

// 관심 취미 해제
router.delete(
  "/:id/pin",
  authenticate,
  validateRequest({
    params: hobbyPinParamsSchema,
  }),
  unpinHobby,
);

export default router;
