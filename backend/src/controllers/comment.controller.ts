import type { Request, Response, NextFunction } from "express";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type { AuthRequest } from "../middlewares/auth.middleware";

import type {
  CreateCommentBody,
  UpdateCommentBody,
  CommentPostIdParams,
  CommentIdParams,
} from "../schemas/comment.schema";

import * as commentService from "../services/comment.service";

// ========================================
// 검증 완료 데이터 확인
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
// 댓글 작성
// ========================================

export const createComment = async (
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
      res.locals.validated?.params as CommentPostIdParams | undefined,
    );

    const body = requireValidated(
      res.locals.validated?.body as CreateCommentBody | undefined,
    );

    const comment = await commentService.createComment(
      user.userId,
      params.postId,
      body.content,
    );

    return res.status(201).json({
      message: "댓글 작성 성공",
      data: comment,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 댓글 조회
// ========================================

export const getComments = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const params = requireValidated(
      res.locals.validated?.params as CommentPostIdParams | undefined,
    );

    const comments = await commentService.getComments(params.postId);

    return res.status(200).json({
      message: "댓글 조회 성공",
      data: comments,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 댓글 수정
// ========================================

export const updateComment = async (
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
      res.locals.validated?.params as CommentIdParams | undefined,
    );

    const body = requireValidated(
      res.locals.validated?.body as UpdateCommentBody | undefined,
    );

    const comment = await commentService.updateComment(
      user.userId,
      params.id,
      body.content,
    );

    return res.status(200).json({
      message: "댓글 수정 성공",
      data: comment,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// 댓글 삭제
// ========================================

export const deleteComment = async (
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
      res.locals.validated?.params as CommentIdParams | undefined,
    );

    await commentService.deleteComment(user.userId, params.id);

    return res.status(200).json({
      message: "댓글 삭제 성공",
    });
  } catch (error) {
    next(error);
  }
};
