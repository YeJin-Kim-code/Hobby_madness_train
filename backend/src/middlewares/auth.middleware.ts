import type {
  Request,
  Response,
  NextFunction,
} from "express";

import {
  verifyAccessToken,
  AccessTokenConfigError,
  InvalidAccessTokenError,
} from "../utils/access-token.util";

import type {
  AccessTokenClaims,
} from "../utils/access-token.util";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

export interface AuthRequest extends Request {
  user?: AccessTokenClaims;
}

function invalidToken(): AppError {
  return new AppError(
    401,
    ErrorCode.INVALID_TOKEN,
    "유효하지 않은 인증 토큰입니다."
  );
}

export const authenticate = (
  req: AuthRequest,
  _res: Response,
  next: NextFunction
): void => {
  delete req.user;

  const authorization =
    req.headers.authorization;

  if (
    typeof authorization !== "string" ||
    authorization.length > 4103
  ) {
    next(invalidToken());
    return;
  }

  const match =
    /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i
      .exec(authorization);

  const token = match?.[1];

  if (
    !match ||
    match[0] !== authorization ||
    typeof token !== "string" ||
    token.length === 0
  ) {
    next(invalidToken());
    return;
  }

  try {
    req.user = verifyAccessToken(token);

  } catch (error) {
    if (error instanceof InvalidAccessTokenError) {
      next(invalidToken());
      return;
    }

    if (error instanceof AccessTokenConfigError) {
      next(
        new AppError(
          500,
          ErrorCode.INTERNAL_SERVER_ERROR,
          "서버 인증 설정 오류입니다."
        )
      );
      return;
    }

    next(error);
    return;
  }

  next();
};