import jwt from "jsonwebtoken";

export interface AccessTokenClaims {
  userId: number;
  email: string;
}

interface AccessTokenConfig {
  secret: string;
  issuer: string;
  audience: string;
  ttlSeconds: number;
}

export class AccessTokenConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccessTokenConfigError";
  }
}

export class InvalidAccessTokenError extends Error {
  constructor() {
    super("Invalid access token.");
    this.name = "InvalidAccessTokenError";
  }
}

function readConfig(): AccessTokenConfig {
  const secret = process.env.JWT_SECRET;
  const issuer = process.env.JWT_ISSUER;
  const audience = process.env.JWT_AUDIENCE;
  const rawTtl = process.env.ACCESS_TOKEN_TTL_SECONDS;

  if (
    !secret ||
    Buffer.byteLength(secret, "utf8") < 32 ||
    secret.trim().length === 0
  ) {
    throw new AccessTokenConfigError(
      "JWT_SECRET must contain at least 32 bytes."
    );
  }

  if (!issuer || issuer.trim() !== issuer) {
    throw new AccessTokenConfigError(
      "JWT_ISSUER is invalid."
    );
  }

  if (!audience || audience.trim() !== audience) {
    throw new AccessTokenConfigError(
      "JWT_AUDIENCE is invalid."
    );
  }

  if (!rawTtl || !/^[1-9]\d*$/.test(rawTtl)) {
    throw new AccessTokenConfigError(
      "ACCESS_TOKEN_TTL_SECONDS is invalid."
    );
  }

  const ttlSeconds = Number(rawTtl);

  if (
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > 900
  ) {
    throw new AccessTokenConfigError(
      "Access token TTL must be between 60 and 900 seconds."
    );
  }

  return {
    secret,
    issuer,
    audience,
    ttlSeconds,
  };
}

function isValidIdentity(
  userId: unknown,
  email: unknown
): boolean {
  return (
    typeof userId === "number" &&
    Number.isSafeInteger(userId) &&
    userId > 0 &&
    userId <= 2147483647 &&
    typeof email === "string" &&
    email.length <= 254 &&
    email.trim() === email &&
    /^[^\s@]+@[^\s@]+$/.test(email)
  );
}

export function issueAccessToken(
  claims: AccessTokenClaims
): string {
  const config = readConfig();

  if (
    !isValidIdentity(
      claims?.userId,
      claims?.email
    )
  ) {
    throw new InvalidAccessTokenError();
  }

  return jwt.sign(
    {
      userId: claims.userId,
      email: claims.email,
      tokenType: "access",
    },
    config.secret,
    {
      algorithm: "HS256",
      issuer: config.issuer,
      audience: config.audience,
      expiresIn: config.ttlSeconds,
      subject: String(claims.userId),
    }
  );
}

export function verifyAccessToken(
  token: string
): AccessTokenClaims {
  const config = readConfig();

  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 4096
  ) {
    throw new InvalidAccessTokenError();
  }

  try {
    const decoded = jwt.verify(
      token,
      config.secret,
      {
        algorithms: ["HS256"],
        issuer: config.issuer,
        audience: config.audience,
        clockTolerance: 0,
        maxAge: config.ttlSeconds,
      }
    );

    if (
      typeof decoded === "string" ||
      decoded === null ||
      decoded.tokenType !== "access" ||
      !isValidIdentity(
        decoded.userId,
        decoded.email
      ) ||
      decoded.sub !== String(decoded.userId) ||
      decoded.iss !== config.issuer ||
      decoded.aud !== config.audience ||
      typeof decoded.iat !== "number" ||
      typeof decoded.exp !== "number" ||
      !Number.isSafeInteger(decoded.iat) ||
      !Number.isSafeInteger(decoded.exp) ||
      decoded.iat < 0 ||
      decoded.iat > Math.floor(Date.now() / 1000) ||
      decoded.exp <= decoded.iat ||
      decoded.exp - decoded.iat > config.ttlSeconds
    ) {
      throw new InvalidAccessTokenError();
    }

    return {
      userId: decoded.userId,
      email: decoded.email,
    };
  } catch {
    throw new InvalidAccessTokenError();
  }
}