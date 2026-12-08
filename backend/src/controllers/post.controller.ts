import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import type { AuthRequest } from "../middlewares/auth.middleware";

import type { Request, Response, NextFunction } from "express";
import * as postService from "../services/post.service";

// ========================================
// 게시글 목록 조회
// ========================================
export const getPosts = async (
  req: Request,
  res: Response, next: NextFunction,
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
  res: Response, next: NextFunction,
) => {
  try {
    const postId = Number(req.params.id);

    if (Number.isNaN(postId)) {
      throw new AppError(400, ErrorCode.BAD_REQUEST, "잘못된 게시글 ID입니다.");
    }

    const post = await postService.getPost(postId);

    return res.status(200).json({
      message: "게시글 조회 성공",
      data: post,
    });
  } catch (error) {
    next(error);
  }
};

export const createPost = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;
    const { hobbyId, title, content } = req.body;

    if (!hobbyId || !title || !content) {
      throw new AppError(400, ErrorCode.BAD_REQUEST, "취미, 제목, 내용을 모두 입력해주세요.");
    }

    const post = await postService.createPost(
      userId,
      hobbyId,
      title,
      content
    );

    return res.status(201).json({
      message: "게시글 작성 성공",
      data: post,
    });
  } catch (error) {
    next(error);
  }
};

export const updatePost = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;
    const postId = Number(req.params.id);

    const { hobbyId, title, content } = req.body;

    if (!hobbyId || !title || !content) {
      throw new AppError(400, ErrorCode.BAD_REQUEST, "취미, 제목, 내용을 모두 입력해주세요.");
    }

    const post = await postService.updatePost(
      userId,
      postId,
      title,
      content,
      hobbyId
    );

    return res.status(200).json({
      message: "게시글 수정 성공",
      data: post,
    });
  } catch (error) {
    next(error);
  }
};

export const deletePost = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as AuthRequest).user;

    if (!user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, "인증 정보가 없습니다.");
    }

    const userId = user.userId;
    const postId = Number(req.params.id);

    await postService.deletePost(userId, postId);

    return res.status(200).json({
      message: "게시글 삭제 성공",
    });
  } catch (error) {
    next(error);
  }
};