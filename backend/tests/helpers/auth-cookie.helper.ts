import type { Response } from "supertest";

import type {
  HttpTestClient
} from "./http-client.helper";

import type {
  UserFixture
} from "../fixtures/user.factory";

export type ParsedCookie = Readonly<{
  name: string;
  value: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string | null;
  path: string | null;
  domain: string | null;
  maxAge: number | null;
  expires: string | null;
}>;

export function readSetCookieHeaders(
  response: Response
): string[] {
  const value: unknown =
    response.headers["set-cookie"];

  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    if (!value.every(
      item => typeof item === "string"
    )) {
      throw new Error(
        "Invalid Set-Cookie headers"
      );
    }

    return [...value];
  }

  return [];
}

export function parseSetCookie(
  header: string
): ParsedCookie {
  const parts = header.split(";");
  const first = parts.shift()?.trim() ?? "";
  const separator = first.indexOf("=");

  if (separator <= 0) {
    throw new Error(
      "Invalid Set-Cookie header"
    );
  }

  const name = first.slice(0, separator).trim();
  const value = first.slice(separator + 1);

  if (!name || /\s/.test(name)) {
    throw new Error(
      "Invalid cookie name"
    );
  }

  const attributes =
    new Map<string, string>();

  for (const part of parts) {
    const item = part.trim();

    if (!item) {
      continue;
    }

    const index = item.indexOf("=");

    const key = (
      index < 0
        ? item
        : item.slice(0, index)
    ).trim().toLowerCase();

    const attributeValue =
      index < 0
        ? ""
        : item.slice(index + 1).trim();

    attributes.set(
      key,
      attributeValue
    );
  }

  const rawMaxAge =
    attributes.get("max-age");

  let maxAge: number | null = null;

  if (
    rawMaxAge !== undefined &&
    /^-?\d+$/.test(rawMaxAge)
  ) {
    const parsed = Number(rawMaxAge);

    if (Number.isSafeInteger(parsed)) {
      maxAge = parsed;
    }
  }

  return Object.freeze({
    name,
    value,
    httpOnly: attributes.has("httponly"),
    secure: attributes.has("secure"),
    sameSite:
      attributes.get("samesite")
        ?.toLowerCase() ?? null,
    path: attributes.get("path") ?? null,
    domain: attributes.get("domain") ?? null,
    maxAge,
    expires:
      attributes.get("expires") ?? null
  });
}

export function findResponseCookie(
  response: Response,
  name: string
): ParsedCookie {
  const cookies = readSetCookieHeaders(response)
    .map(parseSetCookie)
    .filter(cookie => cookie.name === name);

  const cookie = cookies[0];

  if (cookies.length !== 1 || !cookie) {
    throw new Error(
      "Expected exactly one matching cookie"
    );
  }

  return cookie;
}

export function toCookieRequestHeader(
  cookie: ParsedCookie
): string {
  if (
    !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
      .test(cookie.name) ||
    /[;\r\n]/.test(cookie.value)
  ) {
    throw new Error(
      "Unsafe cookie request value"
    );
  }

  return cookie.name + "=" + cookie.value;
}

export function isCookieExpired(
  cookie: ParsedCookie,
  now = Date.now()
): boolean {
  if (cookie.maxAge !== null) {
    return cookie.maxAge <= 0;
  }

  if (cookie.expires === null) {
    return false;
  }

  const expiry = Date.parse(
    cookie.expires
  );

  return Number.isFinite(expiry) &&
    expiry <= now;
}

function asObject(
  value: unknown
): Record<string, unknown> | undefined {
  return typeof value === "object" &&
    value !== null
      ? value as Record<string, unknown>
      : undefined;
}

export function extractAccessToken(
  response: Response
): string {
  const body = asObject(response.body);
  const data = asObject(body?.data);

  const token =
    data?.accessToken ??
    body?.accessToken;

  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
      .test(token)
  ) {
    throw new Error(
      "Missing or invalid access token"
    );
  }

  return token;
}

export async function loginTestUser(
  client: HttpTestClient,
  fixture: Pick<
    UserFixture,
    "email" | "password"
  >
) {
  const response = await client.post(
    "/api/auth/login",
    {
      body: {
        email: fixture.email,
        password: fixture.password
      }
    }
  );

  if (response.status !== 200) {
    throw new Error(
      "Test login failed: HTTP " +
      response.status
    );
  }

  return {
    response,
    accessToken:
      extractAccessToken(response)
  };
}

export async function refreshTestSession(
  client: HttpTestClient,
  cookie?: ParsedCookie
) {
  const response = await client.post(
    "/api/auth/refresh",
    cookie === undefined
      ? {}
      : {
        headers: {
          Cookie: toCookieRequestHeader(cookie)
        }
      }
  );

  if (response.status !== 200) {
    throw new Error(
      "Test refresh failed: HTTP " +
      response.status
    );
  }

  return {
    response,
    accessToken:
      extractAccessToken(response)
  };
}

export async function logoutTestSession(
  client: HttpTestClient,
  accessToken?: string
) {
  const response = await client.post(
    "/api/auth/logout",
    accessToken === undefined
      ? {}
      : { accessToken }
  );

  if (
    response.status !== 200 &&
    response.status !== 204
  ) {
    throw new Error(
      "Test logout failed: HTTP " +
      response.status
    );
  }

  return response;
}
