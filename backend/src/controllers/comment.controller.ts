import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import type { AuthRequest } from "../middlewares/auth.middleware";

import type { Request, Response, NextFunction } from "express";
import * as commentService from "../services/comment.service";


// 댓글 작성
export const createComment = async (
  req: Request,
  res: Response, next: NextFunction
) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;
    const postId = Number(req.params.postId);

    const { content } = req.body;

    if (!content) {
      throw new AppError(400, ErrorCode.BAD_REQUEST, "댓글 내용을 입력해주세요.");
    }

    const comment = await commentService.createComment(
      userId,
      postId,
      content
    );

    return res.status(201).json({
      message: "댓글 작성 성공",
      data: comment,
    });
  } catch (error) {
    next(error);
  }
};


// 댓글 조회
export const getComments = async (
  req: Request,
  res: Response, next: NextFunction
) => {
  try {
    const postId = Number(req.params.postId);

    const comments = await commentService.getComments(postId);

    return res.status(200).json({
      message: "댓글 조회 성공",
      data: comments,
    });
  } catch (error) {
    next(error);
  }
};


// 댓글 수정
export const updateComment = async (
  req: Request,
  res: Response, next: NextFunction
) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;
    const commentId = Number(req.params.id);

    const { content } = req.body;

    if (!content) {
      throw new AppError(400, ErrorCode.BAD_REQUEST, "댓글 내용을 입력해주세요.");
    }

    const comment = await commentService.updateComment(
      userId,
      commentId,
      content
    );

    return res.status(200).json({
      message: "댓글 수정 성공",
      data: comment,
    });
  } catch (error) {
    next(error);
  }
};


// 댓글 삭제
export const deleteComment = async (
  req: Request,
  res: Response, next: NextFunction
) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;
    const commentId = Number(req.params.id);

    await commentService.deleteComment(
      userId,
      commentId
    );

    return res.status(200).json({
      message: "댓글 삭제 성공",
    });
  } catch (error) {
    next(error);
  }
};