import { getRequestLogger } from "../utils/request-context";
import type { RequestHandler } from "express";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

export function resolveAllowedOrigin(
  configuredOrigin: string | undefined,
  environment: string | undefined
): string {
  if (
    environment !== "development" &&
    environment !== "test" &&
    environment !== "production"
  ) {
    throw new Error(
      "Invalid authentication environment."
    );
  }

  if (
    typeof configuredOrigin !== "string" ||
    configuredOrigin.length === 0 ||
    configuredOrigin !== configuredOrigin.trim()
  ) {
    throw new Error(
      "FRONTEND_URL must be configured."
    );
  }

  let parsed: URL;

  try {
    parsed = new URL(configuredOrigin);
  } catch {
    throw new Error(
      "Invalid FRONTEND_URL origin."
    );
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:"
  ) {
    throw new Error(
      "Unsupported frontend origin protocol."
    );
  }

  if (
    environment === "production" &&
    parsed.protocol !== "https:"
  ) {
    throw new Error(
      "Production frontend origin requires HTTPS."
    );
  }

  if (
    parsed.origin !== configuredOrigin ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error(
      "FRONTEND_URL must be a canonical origin."
    );
  }

  return parsed.origin;
}

export const authNoStore: RequestHandler = (
  _req,
  res,
  next
) => {
  res.setHeader(
    "Cache-Control",
    "no-store"
  );

  next();
};

export function requireAuthOrigin(
  allowedOrigin: string
): RequestHandler {
  return (req, _res, next) => {
    if (
      req.method === "GET" ||
      req.method === "HEAD" ||
      req.method === "OPTIONS"
    ) {
      next();
      return;
    }

    const origin = req.headers.origin;

    if (
      typeof origin !== "string" ||
      origin !== allowedOrigin
    ) {

      _res.locals.authFailureLogged = true;

      getRequestLogger().warn(
        {
          event: "auth.origin.rejected",
          statusCode: 403,
          errorCode: ErrorCode.FORBIDDEN,
        },
        "Authentication request origin rejected",
      );

      next(
        new AppError(
          403,
          ErrorCode.FORBIDDEN,
          "허용되지 않은 요청 출처입니다."
        )
      );

      return;
    }

    next();
  };
}
