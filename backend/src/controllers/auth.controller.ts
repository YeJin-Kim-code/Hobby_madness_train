import type { Request, Response, NextFunction } from "express";

import { AuthService } from "../services/auth.service";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import type { SignupBody, LoginBody } from "../schemas/auth.schema";

export class AuthController {
  private authService = new AuthService();

  signup = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const body = res.locals.validated?.body as SignupBody | undefined;

      if (!body) {
        throw new AppError(
          500,
          ErrorCode.INTERNAL_SERVER_ERROR,
          "서버 오류가 발생했습니다.",
        );
      }

      const user = await this.authService.signup(body);

      return res.status(201).json({
        message: "회원가입 성공",
        data: user,
      });
    } catch (error) {
      next(error);
    }
  };

  login = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const body = res.locals.validated?.body as LoginBody | undefined;

      if (!body) {
        throw new AppError(
          500,
          ErrorCode.INTERNAL_SERVER_ERROR,
          "서버 오류가 발생했습니다.",
        );
      }

      const result = await this.authService.login(body);

      return res.status(200).json({
        message: "로그인 성공",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
