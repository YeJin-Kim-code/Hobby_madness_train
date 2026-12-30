import type { RequestHandler } from "express";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(
    new AppError(
      404,
      ErrorCode.ROUTE_NOT_FOUND,
      "요청한 API를 찾을 수 없습니다.",
    ),
  );
};
