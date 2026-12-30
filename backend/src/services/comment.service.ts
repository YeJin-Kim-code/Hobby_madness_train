import type { EntityManager } from "typeorm";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import { AppDataSource } from "../config/data-source";
import { Comment } from "../entities/comment.entity";
import { User } from "../entities/user.entity";
import { Post } from "../entities/post.entity";

const commentRepository = AppDataSource.getRepository(Comment);
const userRepository = AppDataSource.getRepository(User);
const postRepository = AppDataSource.getRepository(Post);

// ========================================
// 댓글 응답 데이터 변환
// ========================================
// 사용자 정보 중 id와 nickname만 반환한다.
// 이메일, 비밀번호 해시 등 민감정보 노출 방지
const toCommentResponse = (comment: Comment) => {
  return {
    ...comment,
    user: {
      id: comment.user.id,
      nickname: comment.user.nickname,
    },
  };
};

// ========================================
// 댓글 작성
// ========================================
export const createComment = async (
  userId: number,
  postId: number,
  content: string,
  transactionManager?: EntityManager,
) => {
  const operation = async (manager: EntityManager) => {
    const userRepository = manager.getRepository(User);
    const postRepository = manager.getRepository(Post);
    const commentRepository = manager.getRepository(Comment);

  const user = await userRepository.findOne({
    where: { id: userId },
  });

  if (!user) {
    throw new AppError(404, ErrorCode.USER_NOT_FOUND, "사용자를 찾을 수 없습니다.");
  }

  const post = await postRepository.findOne({
    where: { id: postId },
  });

  if (!post) {
    throw new AppError(404, ErrorCode.POST_NOT_FOUND, "게시글을 찾을 수 없습니다.");
  }

  const comment = commentRepository.create({
    user,
    post,
    content,
  });

  const savedComment = await commentRepository.save(comment);

  return toCommentResponse(savedComment);
  };

  if (transactionManager) {
    if (!transactionManager.queryRunner?.isTransactionActive) {
      throw new Error("An active transaction is required.");
    }

    return operation(transactionManager);
  }

  return AppDataSource.transaction(operation);
};

// ========================================
// 댓글 목록 조회
// ========================================
export const getComments = async (postId: number) => {
  const post = await postRepository.findOne({
    where: { id: postId },
  });

  if (!post) {
    throw new AppError(404, ErrorCode.POST_NOT_FOUND, "게시글을 찾을 수 없습니다.");
  }

  const comments = await commentRepository.find({
    where: {
      post: {
        id: postId,
      },
    },

    relations: {
      user: true,
    },

    order: {
      createdAt: "ASC",
    },
  });

  return comments.map(toCommentResponse);
};

// ========================================
// 댓글 수정
// ========================================
export const updateComment = async (
  userId: number,
  commentId: number,
  content: string,
  transactionManager?: EntityManager,
) => {
  const operation = async (manager: EntityManager) => {
    const commentRepository = manager.getRepository(Comment);

  const comment = await commentRepository.findOne({
    where: {
      id: commentId,
    },
    lock: { mode: "pessimistic_write" },

    relations: {
      user: true,
    },
  });

  if (!comment) {
    throw new AppError(404, ErrorCode.COMMENT_NOT_FOUND, "댓글을 찾을 수 없습니다.");
  }

  // 댓글 작성자만 수정 가능
  if (comment.user.id !== userId) {
    throw new AppError(403, ErrorCode.FORBIDDEN, "해당 작업에 대한 권한이 없습니다.");
  }

  comment.content = content;

  const savedComment = await commentRepository.save(comment);

  return toCommentResponse(savedComment);
  };

  if (transactionManager) {
    if (!transactionManager.queryRunner?.isTransactionActive) {
      throw new Error("An active transaction is required.");
    }

    return operation(transactionManager);
  }

  return AppDataSource.transaction(operation);
};

// ========================================
// 댓글 삭제
// ========================================
export const deleteComment = async (
  userId: number,
  commentId: number,
  transactionManager?: EntityManager,
) => {
  const operation = async (manager: EntityManager) => {
    const commentRepository = manager.getRepository(Comment);

  const comment = await commentRepository.findOne({
    where: {
      id: commentId,
    },
    lock: { mode: "pessimistic_write" },

    relations: {
      user: true,
    },
  });

  if (!comment) {
    throw new AppError(404, ErrorCode.COMMENT_NOT_FOUND, "댓글을 찾을 수 없습니다.");
  }

  // 댓글 작성자만 삭제 가능
  if (comment.user.id !== userId) {
    throw new AppError(403, ErrorCode.FORBIDDEN, "해당 작업에 대한 권한이 없습니다.");
  }

  await commentRepository.remove(comment);
  };

  if (transactionManager) {
    if (!transactionManager.queryRunner?.isTransactionActive) {
      throw new Error("An active transaction is required.");
    }

    return operation(transactionManager);
  }

  return AppDataSource.transaction(operation);
};
