import { AppDataSource } from "../config/data-source";
import { executeIdempotentRequest } from "../services/idempotency-executor.service";
import { IdempotencyApiScope } from "../utils/idempotency-scope";
import { readIdempotencyKey } from "../utils/idempotency-header";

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

    const result = await executeIdempotentRequest(
      AppDataSource.manager,
      {
        context: {
          userId: user.userId,
          apiScope: IdempotencyApiScope.COMMENT_CREATE,
          key: readIdempotencyKey(req),
          method: req.method,
          params,
          query: {},
          body,
        },

        async operation(manager, context) {
          const comment = await commentService.createComment(
            context.userId,
            (context.params as CommentPostIdParams).postId,
            (context.body as CreateCommentBody).content,
            manager,
          );

          return {
            statusCode: 201,
            body: {
              message: "댓글 작성 성공",
              data: comment,
            },
          };
        },
      },
    );

    return res.status(result.statusCode).json(result.body);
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

    const result = await executeIdempotentRequest(
      AppDataSource.manager,
      {
        context: {
          userId: user.userId,
          apiScope: IdempotencyApiScope.COMMENT_UPDATE,
          key: readIdempotencyKey(req),
          method: req.method,
          params,
          query: {},
          body,
        },

        async operation(manager, context) {
          const comment = await commentService.updateComment(
            context.userId,
            (context.params as CommentIdParams).id,
            (context.body as UpdateCommentBody).content,
            manager,
          );

          return {
            statusCode: 200,
            body: {
              message: "댓글 수정 성공",
              data: comment,
            },
          };
        },
      },
    );

    return res.status(result.statusCode).json(result.body);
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

    const result = await executeIdempotentRequest(
      AppDataSource.manager,
      {
        context: {
          userId: user.userId,
          apiScope: IdempotencyApiScope.COMMENT_DELETE,
          key: readIdempotencyKey(req),
          method: req.method,
          params,
          query: {},
          body: {},
        },

        async operation(manager, context) {
          await commentService.deleteComment(
            context.userId,
            (context.params as CommentIdParams).id,
            manager,
          );

          return {
            statusCode: 200,
            body: {
              message: "댓글 삭제 성공",
            },
          };
        },
      },
    );

    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    next(error);
  }
};
