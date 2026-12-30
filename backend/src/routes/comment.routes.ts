import { Router } from "express";

import {
  createComment,
  getComments,
  updateComment,
  deleteComment,
} from "../controllers/comment.controller";

import { authenticate } from "../middlewares/auth.middleware";

import { validateRequest } from "../middlewares/validation.middleware";

import {
  createCommentBodySchema,
  updateCommentBodySchema,
  commentPostIdParamsSchema,
  commentIdParamsSchema,
} from "../schemas/comment.schema";

const router = Router();

// 댓글 작성
router.post(
  "/posts/:postId/comments",
  authenticate,
  validateRequest({
    params: commentPostIdParamsSchema,
    body: createCommentBodySchema,
  }),
  createComment,
);

// 댓글 조회
router.get(
  "/posts/:postId/comments",
  validateRequest({
    params: commentPostIdParamsSchema,
  }),
  getComments,
);

// 댓글 수정
router.patch(
  "/comments/:id",
  authenticate,
  validateRequest({
    params: commentIdParamsSchema,
    body: updateCommentBodySchema,
  }),
  updateComment,
);

// 댓글 삭제
router.delete(
  "/comments/:id",
  authenticate,
  validateRequest({
    params: commentIdParamsSchema,
  }),
  deleteComment,
);

export default router;
