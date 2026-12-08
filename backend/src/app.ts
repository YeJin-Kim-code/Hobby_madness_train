import express from "express";
import cors from "cors";

import authRouter from "./routes/auth.routes";
import hobbyRoutes from "./routes/hobby.routes";
import hobbyRecordRoutes from "./routes/hobby-record.routes";
import stampRoutes from "./routes/stamp.routes";
import postRoutes from "./routes/post.route";
import commentRoutes from "./routes/comment.routes";
import dashboardRoutes from "./routes/dashboard.routes";
import mypageRoutes from "./routes/mypage.routes";
import aiRouter from "./routes/ai.router";

import { notFoundHandler } from "./middlewares/not-found.middleware";
import { errorHandler } from "./middlewares/error.middleware";

const app = express();

// ========================================
// CORS 설정
// ========================================
//
// 개발 환경:
// FRONTEND_URL=http://localhost:5173
//
// 배포 환경:
// FRONTEND_URL=https://배포된-프론트주소
//
// 프론트 주소가 변경되어도 코드를 수정하지 않고
// 환경변수만 변경할 수 있도록 구성한다.
//
const isProduction = process.env.NODE_ENV === "production";

const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";

// Express 정보 노출 방지
app.disable("x-powered-by");

// 개발 환경에서만 CORS 허용
if (!isProduction) {
  app.use(
    cors({
      origin: frontendUrl,
    }),
  );
}

// ========================================
// JSON Body Parser
// ========================================

app.use(express.json());

// ========================================
// Routes
// ========================================
// 모든 API 경로를 /api 접두사로 통일
app.use("/api/auth", authRouter);

app.use("/api/hobbies", hobbyRoutes);
app.use("/api/hobby-records", hobbyRecordRoutes);
app.use("/api/stamps", stampRoutes);

app.use("/api/posts", postRoutes);
app.use("/api", commentRoutes);

app.use("/api/dashboard", dashboardRoutes);
app.use("/api/mypage", mypageRoutes);
app.use("/api/ai", aiRouter);

// ========================================
// 404 및 전역 오류 처리
// ========================================

// 등록되지 않은 API 요청 처리
app.use(notFoundHandler);

// 전역 오류 처리 미들웨어
// 반드시 모든 라우터와 일반 미들웨어 뒤에 등록
app.use(errorHandler);

export default app;
