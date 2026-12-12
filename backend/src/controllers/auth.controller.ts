import type {
  Request,
  Response,
  NextFunction,
} from "express";

import { AuthService } from "../services/auth.service";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type {
  SignupBody,
  LoginBody,
} from "../schemas/auth.schema";

import {
  setRefreshTokenCookie,
  readRefreshTokenCookie,
  clearRefreshTokenCookie,
} from "../utils/refresh-cookie.util";

export class AuthController {
  constructor(
    private readonly authService: AuthService =
      new AuthService(),
  ) {}

  signup = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const body =
        res.locals.validated?.body as SignupBody | undefined;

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

  login = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const body =
        res.locals.validated?.body as LoginBody | undefined;

      if (!body) {
        throw new AppError(
          500,
          ErrorCode.INTERNAL_SERVER_ERROR,
          "서버 오류가 발생했습니다.",
        );
      }

      const result = await this.authService.login(body);

      setRefreshTokenCookie(
        res,
        result.refreshSession.refreshToken,
        result.refreshSession.expiresAt,
      );

      res.setHeader("Cache-Control", "no-store");

      return res.status(200).json({
        message: "로그인 성공",

        data: {
          accessToken: result.accessToken,

          user: {
            id: result.user.id,
            email: result.user.email,
            nickname: result.user.nickname,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  };

  refresh = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      res.setHeader("Cache-Control", "no-store");

      const refreshToken =
        readRefreshTokenCookie(req);

      if (!refreshToken) {
        throw new AppError(
          401,
          ErrorCode.INVALID_TOKEN,
          "유효하지 않은 인증 토큰입니다."
        );
      }

      const result =
        await this.authService.refresh(
          refreshToken
        );

      setRefreshTokenCookie(
        res,
        result.refreshToken,
        result.expiresAt
      );

      return res.status(200).json({
        message: "인증 토큰 갱신 성공",
        data: {
          accessToken: result.accessToken,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  logout = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      res.setHeader("Cache-Control", "no-store");

      const refreshToken =
        readRefreshTokenCookie(req);

      await this.authService.logout(
        refreshToken
      );

      clearRefreshTokenCookie(res);

      return res.status(200).json({
        message: "로그아웃 성공",
      });
    } catch (error) {
      next(error);
    }
  };
}