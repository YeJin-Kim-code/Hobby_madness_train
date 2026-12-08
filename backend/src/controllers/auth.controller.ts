import type { Request, Response, NextFunction } from "express";

import { AuthService } from "../services/auth.service";

export class AuthController {
  private authService = new AuthService();

  signup = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await this.authService.signup(req.body);

      return res.status(201).json({
        message: "회원가입 성공",
        data: user,
      });
    } catch (error) {
      next(error);
    }
  };

  login = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await this.authService.login(req.body);

      return res.status(200).json({
        message: "로그인 성공",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
