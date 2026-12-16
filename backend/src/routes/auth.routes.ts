import { createIpRateLimitMiddleware } from "../middlewares/rate-limit.middleware";
import { Router } from "express";

import { AuthController } from "../controllers/auth.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import {
  signupBodySchema,
  loginBodySchema,
  authSessionBodySchema,
  authSessionQuerySchema,
} from "../schemas/auth.schema";

const router = Router();
const authController = new AuthController();

router.post(
  "/signup",
    createIpRateLimitMiddleware("SIGNUP"),
  validateRequest({
    body: signupBodySchema,
  }),
  authController.signup,
);

router.post(
  "/login",
    createIpRateLimitMiddleware("LOGIN"),
  validateRequest({
    body: loginBodySchema,
  }),
  authController.login,
);

router.post(
  "/refresh",
    createIpRateLimitMiddleware("REFRESH"),
  validateRequest({
    body: authSessionBodySchema,
    query: authSessionQuerySchema,
  }),
  authController.refresh,
);

router.post(
  "/logout",
    createIpRateLimitMiddleware("PUBLIC"),
  validateRequest({
    body: authSessionBodySchema,
    query: authSessionQuerySchema,
  }),
  authController.logout,
);

export default router;
