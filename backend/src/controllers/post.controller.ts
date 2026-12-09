import type { Request, Response, NextFunction } from "express";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type { AuthRequest } from "../middlewares/auth.middleware";

import type {
  CreatePostBody,
  UpdatePostBody,
  PostIdParams,
} from "../schemas/post.schema";

import * as postService from "../services/post.service";

// ========================================
// 검증된 데이터 존재 여부 확인
// ========================================
function requireValidated<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new AppError(
      500,
      ErrorCode.INTERNAL_SERVER_ERROR,
      "서버 오류가 발생했습니다.",
    );
  }

  return value;
}

// ========================================
// 게시글 목록 조회
// ========================================
export const getPosts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const posts = await postService.getPosts();

    return res.status(200).json({
      message: "게시글 목록 조회 성공",
      data: posts,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 게시글 상세 조회
// ========================================
export const getPost = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const params = requireValidated(
      res.locals.validated?.params as PostIdParams | undefined,
    );

    const post = await postService.getPost(params.id);

    return res.status(200).json({
      message: "게시글 조회 성공",
      data: post,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 게시글 작성
// ========================================
export const createPost = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const body = requireValidated(
      res.locals.validated?.body as CreatePostBody | undefined,
    );

    const post = await postService.createPost(
      user.userId,
      body.hobbyId,
      body.title,
      body.content,
    );

    return res.status(201).json({
      message: "게시글 작성 성공",
      data: post,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 게시글 수정
// ========================================
export const updatePost = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as PostIdParams | undefined,
    );

    const body = requireValidated(
      res.locals.validated?.body as UpdatePostBody | undefined,
    );

    const post = await postService.updatePost(
      user.userId,
      params.id,
      body.title,
      body.content,
      body.hobbyId,
    );

    return res.status(200).json({
      message: "게시글 수정 성공",
      data: post,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 게시글 삭제
// ========================================
export const deletePost = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const params = requireValidated(
      res.locals.validated?.params as PostIdParams | undefined,
    );

    await postService.deletePost(user.userId, params.id);

    return res.status(200).json({
      message: "게시글 삭제 성공",
    });
  } catch (error) {
    next(error);
  }
};
