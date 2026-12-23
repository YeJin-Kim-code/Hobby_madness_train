import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";

const TOKEN_BYTES = 32;
const TOKEN_LENGTH = 43;
const MAX_TTL_SECONDS = 604800;

export class RefreshTokenConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefreshTokenConfigError";
  }
}

export class InvalidRefreshTokenError extends Error {
  constructor() {
    super("Invalid refresh token.");
    this.name = "InvalidRefreshTokenError";
  }
}

export class InvalidRefreshTokenTimeError extends Error {
  constructor() {
    super("Invalid refresh token time.");
    this.name = "InvalidRefreshTokenTimeError";
  }
}

function readTtlSeconds(): number {
  const raw =
    process.env.REFRESH_TOKEN_TTL_SECONDS;

  if (!raw || !/^[1-9]\d*$/.test(raw)) {
    throw new RefreshTokenConfigError(
      "REFRESH_TOKEN_TTL_SECONDS is invalid."
    );
  }

  const seconds = Number(raw);

  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 60 ||
    seconds > MAX_TTL_SECONDS
  ) {
    throw new RefreshTokenConfigError(
      "Refresh token TTL must be between 60 and 604800 seconds."
    );
  }

  return seconds;
}

function readTime(value: Date): number {
  if (!(value instanceof Date)) {
    throw new InvalidRefreshTokenTimeError();
  }

  const timestamp = value.getTime();

  if (!Number.isFinite(timestamp)) {
    throw new InvalidRefreshTokenTimeError();
  }

  return timestamp;
}

export function generateRefreshToken(): string {
  return randomBytes(TOKEN_BYTES)
    .toString("base64url");
}

export function isValidRefreshToken(
  token: unknown
): token is string {
  if (
    typeof token !== "string" ||
    token.length !== TOKEN_LENGTH ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return false;
  }

  const decoded = Buffer.from(
    token,
    "base64url"
  );

  return (
    decoded.length === TOKEN_BYTES &&
    decoded.toString("base64url") === token
  );
}

export function hashRefreshToken(
  token: string
): string {
  if (!isValidRefreshToken(token)) {
    throw new InvalidRefreshTokenError();
  }

  return createHash("sha256")
    .update(token, "utf8")
    .digest("hex");
}

export function generateRefreshSessionId(): string {
  return randomUUID();
}

export function calculateRefreshTokenExpiry(
  issuedAt: Date = new Date()
): Date {
  const timestamp = readTime(issuedAt);
  const ttlSeconds = readTtlSeconds();

  const expiresAt = new Date(
    timestamp + ttlSeconds * 1000
  );

  readTime(expiresAt);

  return expiresAt;
}

export function isRefreshTokenExpired(
  expiresAt: Date,
  now: Date = new Date()
): boolean {
  return readTime(now) >= readTime(expiresAt);
}