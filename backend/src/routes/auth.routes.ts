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
  validateRequest({
    body: signupBodySchema,
  }),
  authController.signup,
);

router.post(
  "/login",
  validateRequest({
    body: loginBodySchema,
  }),
  authController.login,
);

router.post(
  "/refresh",
  validateRequest({
    body: authSessionBodySchema,
    query: authSessionQuerySchema,
  }),
  authController.refresh,
);

router.post(
  "/logout",
  validateRequest({
    body: authSessionBodySchema,
    query: authSessionQuerySchema,
  }),
  authController.logout,
);

export default router;
