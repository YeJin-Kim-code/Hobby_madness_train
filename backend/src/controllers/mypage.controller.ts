import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type { Response, NextFunction } from "express";
import { AuthRequest } from "../middlewares/auth.middleware";
import * as mypageService from "../services/mypage.service";

export const getMyPage = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = req.user.userId;

    const myPage = await mypageService.getMyPage(userId);

    return res.status(200).json({
      message: "마이페이지 조회 성공",
      data: myPage,
    });
  } catch (error) {
    next(error);
  }
};
