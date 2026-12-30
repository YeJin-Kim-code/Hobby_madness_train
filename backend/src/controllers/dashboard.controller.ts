import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type { Response, NextFunction } from "express";
import { AuthRequest } from "../middlewares/auth.middleware";
import * as dashboardService from "../services/dashboard.service";

export const getDashboard = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = req.user.userId;

    const dashboard = await dashboardService.getDashboard(userId);

    return res.status(200).json({
      message: "대시보드 조회 성공",
      data: dashboard,
    });
  } catch (error) {
    next(error);
  }
};
