import type { EntityManager } from "typeorm";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import { AppDataSource } from "../config/data-source";
import { Post } from "../entities/post.entity";
import { User } from "../entities/user.entity";
import { Hobby } from "../entities/hobby.entity";
import { Comment } from "../entities/comment.entity";

const postRepository = AppDataSource.getRepository(Post);
const userRepository = AppDataSource.getRepository(User);
const hobbyRepository = AppDataSource.getRepository(Hobby);
const commentRepository = AppDataSource.getRepository(Comment);

// ========================================
// 게시글 응답 데이터 변환
// ========================================
// 사용자 정보 중 id와 nickname만 반환한다.
// 이메일, 비밀번호 해시 등 민감정보 노출 방지
const toPostResponse = (post: Post) => {
  return {
    ...post,
    user: {
      id: post.user.id,
      nickname: post.user.nickname,
    },
  };
};

// ========================================
// 게시글 목록 조회
// ========================================
export const getPosts = async () => {
  const posts = await postRepository.find({
    relations: {
      user: true,
      hobby: true,
    },

    order: {
      createdAt: "DESC",
    },
  });

  /*
   * 현재 Post Entity에 comments 관계가 없기 때문에
   * 댓글 개수를 따로 계산한다.
   *
   * 나중에는 QueryBuilder나 relationCount로
   * 최적화할 수 있다.
   */
  const postsWithCommentCount = await Promise.all(
    posts.map(async (post) => {
      const commentCount = await commentRepository.count({
        where: {
          post: {
            id: post.id,
          },
        },
      });

      return {
        ...toPostResponse(post),
        commentCount,
      };
    }),
  );

  return postsWithCommentCount;
};

// ========================================
// 게시글 상세 조회
// ========================================
export const getPost = async (postId: number) => {
  const post = await postRepository.findOne({
    where: {
      id: postId,
    },

    relations: {
      user: true,
      hobby: true,
    },
  });

  if (!post) {
    throw new AppError(404, ErrorCode.POST_NOT_FOUND, "게시글을 찾을 수 없습니다.");
  }

  const commentCount = await commentRepository.count({
    where: {
      post: {
        id: postId,
      },
    },
  });

  return {
    ...toPostResponse(post),
    commentCount,
  };
};

// ========================================
// 게시글 작성
// ========================================
export const createPost = async (
  userId: number,
  hobbyId: number,
  title: string,
  content: string,
  transactionManager?: EntityManager,
) => {
  const operation = async (manager: EntityManager) => {
    const userRepository = manager.getRepository(User);
    const hobbyRepository = manager.getRepository(Hobby);
    const postRepository = manager.getRepository(Post);

  const user = await userRepository.findOne({
    where: { id: userId },
  });

  if (!user) {
    throw new AppError(404, ErrorCode.USER_NOT_FOUND, "사용자를 찾을 수 없습니다.");
  }

  const hobby = await hobbyRepository.findOne({
    where: { id: hobbyId },
  });

  if (!hobby) {
    throw new AppError(404, ErrorCode.HOBBY_NOT_FOUND, "취미를 찾을 수 없습니다.");
  }

  const post = postRepository.create({
    user,
    hobby,
    title,
    content,
    aiSummary: null,
  });

  const savedPost = await postRepository.save(post);

  return toPostResponse(savedPost);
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
// 게시글 수정
// ========================================
export const updatePost = async (
  userId: number,
  postId: number,
  title: string,
  content: string,
  hobbyId: number,
  transactionManager?: EntityManager,
) => {
  const operation = async (manager: EntityManager) => {
    const postRepository = manager.getRepository(Post);
    const hobbyRepository = manager.getRepository(Hobby);

  const post = await postRepository.findOne({
    where: { id: postId },
    lock: { mode: "pessimistic_write" },

    relations: {
      user: true,
      hobby: true,
    },
  });

  if (!post) {
    throw new AppError(404, ErrorCode.POST_NOT_FOUND, "게시글을 찾을 수 없습니다.");
  }

  // 게시글 작성자만 수정 가능
  if (post.user.id !== userId) {
    throw new AppError(403, ErrorCode.FORBIDDEN, "해당 작업에 대한 권한이 없습니다.");
  }

  const hobby = await hobbyRepository.findOne({
    where: { id: hobbyId },
  });

  if (!hobby) {
    throw new AppError(404, ErrorCode.HOBBY_NOT_FOUND, "취미를 찾을 수 없습니다.");
  }

  post.title = title;
  post.content = content;
  post.hobby = hobby;

  // 게시글 내용이 수정되면 기존 AI 요약은 무효화
  post.aiSummary = null;
  post.aiSummarySourceHash = null;
  post.aiSummaryCacheHash = null;
  post.aiSummaryModel = null;
  post.aiSummaryGeneratedAt = null;
  post.aiSummaryExpiresAt = null;

  const savedPost = await postRepository.save(post);

  const response = toPostResponse(savedPost);

  const {
    aiSummarySourceHash,
    aiSummaryCacheHash,
    aiSummaryModel,
    aiSummaryGeneratedAt,
    aiSummaryExpiresAt,
    ...publicResponse
  } = response;

  return publicResponse;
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
// 게시글 삭제
// ========================================
export const deletePost = async (
  userId: number,
  postId: number,
  transactionManager?: EntityManager,
) => {
  const operation = async (manager: EntityManager) => {
    const postRepository = manager.getRepository(Post);

  const post = await postRepository.findOne({
    where: { id: postId },
    lock: { mode: "pessimistic_write" },

    relations: {
      user: true,
    },
  });

  if (!post) {
    throw new AppError(404, ErrorCode.POST_NOT_FOUND, "게시글을 찾을 수 없습니다.");
  }

  // 게시글 작성자만 삭제 가능
  if (post.user.id !== userId) {
    throw new AppError(403, ErrorCode.FORBIDDEN, "해당 작업에 대한 권한이 없습니다.");
  }

  await postRepository.remove(post);
  };

  if (transactionManager) {
    if (!transactionManager.queryRunner?.isTransactionActive) {
      throw new Error("An active transaction is required.");
    }

    return operation(transactionManager);
  }

  return AppDataSource.transaction(operation);
};
