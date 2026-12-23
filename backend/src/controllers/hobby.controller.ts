import type { Response, NextFunction } from "express";

import type { AuthRequest } from "../middlewares/auth.middleware";
import { HobbyService } from "../services/hobby.service";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import type { HobbyPinParams } from "../schemas/hobby.schema";

const hobbyService = new HobbyService();

// 전체 취미 목록 조회
export const getHobbies = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const hobbies = await hobbyService.getHobbies(req.user.userId);

    return res.status(200).json({
      message: "취미 목록 조회 성공",
      data: hobbies,
    });
  } catch (error) {
    next(error);
  }
};

// 관심 취미 등록
export const pinHobby = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = res.locals.validated?.params as HobbyPinParams | undefined;

    if (!params) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "서버 오류가 발생했습니다.",
      );
    }

    const result = await hobbyService.pinHobby(req.user.userId, params.id);

    return res.status(200).json({
      message: "관심 취미 등록 성공",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// 관심 취미 해제
export const unpinHobby = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = res.locals.validated?.params as HobbyPinParams | undefined;

    if (!params) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "서버 오류가 발생했습니다.",
      );
    }

    const result = await hobbyService.unpinHobby(req.user.userId, params.id);

    return res.status(200).json({
      message: "관심 취미 해제 성공",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};
