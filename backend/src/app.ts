import { createGeneralRateLimitMiddleware } from "./middlewares/rate-limit.middleware";
import healthRoutes from "./routes/health.routes";
import { requestIdMiddleware } from "./middlewares/request-id.middleware";
import { httpLoggerMiddleware } from "./middlewares/http-logger.middleware";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";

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

import {
  resolveAllowedOrigin,
  authNoStore,
  requireAuthOrigin,
} from "./middlewares/auth-security.middleware";

const app = express();

app.set(
    "trust proxy",
    process.env.NODE_ENV === "production"
        ? "loopback"
        : false,
);

app.use(requestIdMiddleware);
app.use(httpLoggerMiddleware);

app.use(
    helmet({
        frameguard: {
            action: "deny",
        },
        contentSecurityPolicy: {
            useDefaults: false,
            directives: {
                defaultSrc: ["'none'"],
                scriptSrc: ["'none'"],
                objectSrc: ["'none'"],
                baseUri: ["'none'"],
                frameAncestors: ["'none'"],
                formAction: ["'none'"],
            },
        },
        strictTransportSecurity: false,
    }),
);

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
const allowedOrigin = resolveAllowedOrigin(
  process.env.FRONTEND_URL,
  process.env.NODE_ENV
);

app.disable("x-powered-by");

// Apply before CORS and JSON parsing so authentication
// errors and preflight responses are not cached.
app.use(healthRoutes);

app.use("/api/auth", authNoStore);

// Reject untrusted origins before authentication handlers.
app.use(
  "/api/auth",
  requireAuthOrigin(allowedOrigin)
);

// Credential CORS is restricted to the configured origin.
app.use(
  cors({
        exposedHeaders: ["X-Request-ID", "Retry-After"],
    origin: (origin, callback) => {
      callback(
        null,
        typeof origin === "string" &&
          origin === allowedOrigin
      );
    },
    credentials: true,
    methods: [
      "GET",
      "HEAD",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Idempotency-Key",
    ],
    optionsSuccessStatus: 204,
  })
);

// JSON Body Parser
app.use((req, res, next): void => {
    const contentLength = req.headers["content-length"];

    const hasBody =
        req.headers["transfer-encoding"] !== undefined ||
        (
            contentLength !== undefined &&
            Number(contentLength) > 0
        );

    if (
        hasBody &&
        !req.is([
            "application/json",
            "application/x-www-form-urlencoded",
        ])
    ) {
        res.status(415).json({
            success: false,
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: "Unsupported request content type.",
            requestId: req.requestId,
        });

        return;
    }

    next();
});

app.use(express.json({ limit: "100kb" }));

app.use(
    express.urlencoded({
        extended: false,
        limit: "100kb",
        parameterLimit: 100,
    }),
);

app.use(
    (
        error: unknown,
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
    ): void => {
        if (
            typeof error === "object" &&
            error !== null &&
            "type" in error &&
            (
                error.type === "entity.too.large" ||
                error.type === "parameters.too.many"
            )
        ) {
            res.status(413).json({
                success: false,
                code: "PAYLOAD_TOO_LARGE",
                message: "Request body exceeds the allowed size.",
                requestId: req.requestId,
            });

            return;
        }

        if (
            typeof error === "object" &&
            error !== null &&
            "type" in error
        ) {
            if (error.type === "entity.parse.failed") {
                res.status(400).json({
                    success: false,
                    code: "INVALID_JSON",
                    message: "Invalid JSON request body.",
                    requestId: req.requestId,
                });

                return;
            }

            if (
                error.type === "charset.unsupported" ||
                error.type === "encoding.unsupported"
            ) {
                res.status(415).json({
                    success: false,
                    code: "UNSUPPORTED_MEDIA_TYPE",
                    message: "Unsupported request encoding.",
                    requestId: req.requestId,
                });

                return;
            }
        }

        next(error);
    },
);

// ========================================
// Routes
// ========================================
// 모든 API 경로를 /api 접두사로 통일
app.use("/api", createGeneralRateLimitMiddleware());
app.use("/api/auth", cookieParser(), authRouter);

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
// Day 8: Backend CI/CD end-to-end deployment verification.
