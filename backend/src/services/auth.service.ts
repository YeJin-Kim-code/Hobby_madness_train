import bcrypt from "bcrypt";

import { AppDataSource } from "../config/data-source";
import { User } from "../entities/user.entity";

import type { SignupDto } from "../dto/signup.dto";
import type { LoginDto } from "../dto/login.dto";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import { issueAccessToken } from "../utils/access-token.util";

import {
  RefreshTokenService,
} from "./refresh-token.service";

import type {
  CreatedRefreshSession,
  RotatedRefreshSession,
} from "./refresh-token.service";

export interface LoginResult {
  accessToken: string;

  user: {
    id: number;
    email: string;
    nickname: string;
  };

  refreshSession: CreatedRefreshSession;
}

export class AuthService {
  private userRepository = AppDataSource.getRepository(User);

  private refreshTokenService =
    new RefreshTokenService(AppDataSource);

  async signup(signupDto: SignupDto) {
    const { email, password, nickname } = signupDto;

    const existingUser = await this.userRepository.findOne({
      where: { email },
    });

    if (existingUser) {
      throw new AppError(
        409,
        ErrorCode.EMAIL_ALREADY_EXISTS,
        "이미 사용 중인 이메일입니다.",
      );
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = this.userRepository.create({
      email,
      password: hashedPassword,
      nickname,
    });

    await this.userRepository.save(user);

    return {
      id: user.id,
      email: user.email,
      nickname: user.nickname,
      createdAt: user.createdAt,
    };
  }

  async login(loginDto: LoginDto): Promise<LoginResult> {
    const { email, password } = loginDto;

    const user = await this.userRepository.findOne({
      where: { email },
      select: {
        id: true,
        email: true,
        password: true,
        nickname: true,
      },
    });

    if (!user) {
      throw new AppError(
        401,
        ErrorCode.INVALID_CREDENTIALS,
        "이메일 또는 비밀번호가 올바르지 않습니다.",
      );
    }

    const isPasswordValid = await bcrypt.compare(
      password,
      user.password,
    );

    if (!isPasswordValid) {
      throw new AppError(
        401,
        ErrorCode.INVALID_CREDENTIALS,
        "이메일 또는 비밀번호가 올바르지 않습니다.",
      );
    }

    const environment = process.env.NODE_ENV;

    if (
      environment !== "development" &&
      environment !== "test" &&
      environment !== "production"
    ) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "서버 인증 설정 오류입니다.",
      );
    }

    const accessToken = issueAccessToken({
      userId: user.id,
      email: user.email,
    });

    const refreshSession =
      await this.refreshTokenService.createSession(user.id);

    return {
      accessToken,

      user: {
        id: user.id,
        email: user.email,
        nickname: user.nickname,
      },

      refreshSession,
    };
  }

  async refresh(
    refreshToken: string
  ): Promise<RotatedRefreshSession> {
    const environment = process.env.NODE_ENV;

    if (
      environment !== "development" &&
      environment !== "test" &&
      environment !== "production"
    ) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "서버 인증 설정 오류입니다."
      );
    }

    return this.refreshTokenService.rotateSession(
      refreshToken
    );
  }

  async logout(
    refreshToken: string | null
  ): Promise<void> {
    const environment = process.env.NODE_ENV;

    if (
      environment !== "development" &&
      environment !== "test" &&
      environment !== "production"
    ) {
      throw new AppError(
        500,
        ErrorCode.INTERNAL_SERVER_ERROR,
        "서버 인증 설정 오류입니다."
      );
    }

    await this.refreshTokenService.logoutSession(
      refreshToken
    );
  }
}