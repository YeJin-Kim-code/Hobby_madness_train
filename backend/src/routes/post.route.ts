import { Router } from "express";

import { authenticate } from "../middlewares/auth.middleware";
import { validateRequest } from "../middlewares/validation.middleware";

import {
  createPostBodySchema,
  updatePostBodySchema,
  postIdParamsSchema,
} from "../schemas/post.schema";

import * as postController from "../controllers/post.controller";

const router = Router();

// 게시글 목록
router.get("/", postController.getPosts);

// 게시글 상세
router.get(
  "/:id",
  validateRequest({
    params: postIdParamsSchema,
  }),
  postController.getPost,
);

// 게시글 작성
router.post(
  "/",
  authenticate,
  validateRequest({
    body: createPostBodySchema,
  }),
  postController.createPost,
);

// 게시글 수정
router.put(
  "/:id",
  authenticate,
  validateRequest({
    params: postIdParamsSchema,
    body: updatePostBodySchema,
  }),
  postController.updatePost,
);

// 게시글 삭제
router.delete(
  "/:id",
  authenticate,
  validateRequest({
    params: postIdParamsSchema,
  }),
  postController.deletePost,
);

export default router;
