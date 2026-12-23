import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import type { AuthRequest } from "../middlewares/auth.middleware";

import type { Request, Response, NextFunction } from "express";
import * as stampService from "../services/stamp.service";

export const getMyStamps = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;

    const stamps = await stampService.getMyStamps(userId);

    return res.status(200).json({
      message: "스탬프 목록 조회 성공",
      data: stamps,
    });
  } catch (error) {
    next(error);
  }
};

export const getMyStampSummary = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;

    const summary = await stampService.getMyStampSummary(userId);

    return res.status(200).json({
      message: "스탬프 요약 조회 성공",
      data: summary,
    });
  } catch (error) {
    next(error);
  }
};