import type {
  Request,
  Response,
  CookieOptions,
} from "express";

import {
  isValidRefreshToken,
  InvalidRefreshTokenError,
  InvalidRefreshTokenTimeError,
} from "./refresh-token.util";

export const REFRESH_COOKIE_NAME = "refreshToken";

const REFRESH_COOKIE_PATH = "/api/auth";
const MAX_SESSION_MS = 604800000;

export class RefreshCookieConfigError extends Error {
  constructor() {
    super("Invalid cookie environment configuration.");
    this.name = "RefreshCookieConfigError";
  }
}

function baseCookieOptions(): CookieOptions {
  const environment = process.env.NODE_ENV;

  if (
    environment !== "development" &&
    environment !== "test" &&
    environment !== "production"
  ) {
    throw new RefreshCookieConfigError();
  }

  return {
    httpOnly: true,
    secure: environment === "production",
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
  };
}

function remainingLifetime(
  expiresAt: Date,
  now: Date
): number {
  if (
    !(expiresAt instanceof Date) ||
    !(now instanceof Date)
  ) {
    throw new InvalidRefreshTokenTimeError();
  }

  const expiry = expiresAt.getTime();
  const current = now.getTime();

  if (
    !Number.isFinite(expiry) ||
    !Number.isFinite(current)
  ) {
    throw new InvalidRefreshTokenTimeError();
  }

  const remaining = expiry - current;

  if (
    remaining < 1000 ||
    remaining > MAX_SESSION_MS
  ) {
    throw new InvalidRefreshTokenTimeError();
  }

  return remaining;
}

export function setRefreshTokenCookie(
  res: Response,
  token: string,
  expiresAt: Date,
  now: Date = new Date()
): void {
  if (!isValidRefreshToken(token)) {
    throw new InvalidRefreshTokenError();
  }

  const maxAge = remainingLifetime(
    expiresAt,
    now
  );

  res.cookie(
    REFRESH_COOKIE_NAME,
    token,
    {
      ...baseCookieOptions(),
      maxAge,
    }
  );
}

export function clearRefreshTokenCookie(
  res: Response
): void {
  res.clearCookie(
    REFRESH_COOKIE_NAME,
    baseCookieOptions()
  );
}

export function readRefreshTokenCookie(
  req: Request
): string | null {
  const token: unknown =
    req.cookies?.[REFRESH_COOKIE_NAME];

  if (!isValidRefreshToken(token)) {
    return null;
  }

  return token;
}