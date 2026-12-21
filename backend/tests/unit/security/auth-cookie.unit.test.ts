import express from "express";
import type { Response } from "supertest";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  parseSetCookie,
  readSetCookieHeaders,
  findResponseCookie,
  toCookieRequestHeader,
  isCookieExpired,
  extractAccessToken,
  loginTestUser,
  refreshTestSession,
  logoutTestSession
} from "../../helpers/auth-cookie.helper";

import {
  createHttpTestClient
} from "../../helpers/http-client.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

const TOKEN_A = "header.payload.signature";
const TOKEN_B = "header.newpayload.signature";
const COOKIE_NAME = "refresh_token";

function fakeResponse(
  body: unknown = {},
  cookies?: string | string[]
): Response {
  return {
    body,
    headers: cookies === undefined
      ? {}
      : { "set-cookie": cookies }
  } as unknown as Response;
}

function createAuthProbeClient() {
  const app = express();

  app.use(express.json());

  app.post("/api/auth/login", (req, res) => {
    if (req.body.password === "invalid") {
      res.status(401).json({
        secret: req.body.password
      });

      return;
    }

    res.cookie(
      COOKIE_NAME,
      "refresh-a",
      {
        httpOnly: true,
        sameSite: "lax",
        path: "/api/auth"
      }
    );

    res.json({
      data: {
        accessToken: TOKEN_A
      }
    });
  });

  app.post("/api/auth/refresh", (req, res) => {
    if (!req.get("Cookie")?.includes(
      COOKIE_NAME + "="
    )) {
      res.status(401).json({
        code: "UNAUTHORIZED"
      });

      return;
    }

    res.cookie(
      COOKIE_NAME,
      "refresh-b",
      {
        httpOnly: true,
        sameSite: "lax",
        path: "/api/auth"
      }
    );

    res.json({
      accessToken: TOKEN_B
    });
  });

  app.post("/api/auth/logout", (_req, res) => {
    res.clearCookie(COOKIE_NAME, {
      path: "/api/auth"
    });

    res.status(200).json({
      success: true
    });
  });

  app.get("/api/auth/probe", (req, res) => {
    res.json({
      cookie: req.get("Cookie") ?? null
    });
  });

  return createHttpTestClient(app);
}

describe("Cookie header helpers", () => {
  it("reads a single Set-Cookie header", () => {
    expect(readSetCookieHeaders(
      fakeResponse({}, "session=abc")
    )).toEqual(["session=abc"]);
  });

  it("reads multiple Set-Cookie headers", () => {
    expect(readSetCookieHeaders(
      fakeResponse({}, [
        "a=1",
        "b=2"
      ])
    )).toEqual(["a=1", "b=2"]);
  });

  it("handles missing Set-Cookie headers", () => {
    expect(readSetCookieHeaders(
      fakeResponse()
    )).toEqual([]);
  });

  it("parses cookie names and values", () => {
    const cookie = parseSetCookie(
      "refresh_token=abc=="
    );

    expect(cookie.name)
      .toBe("refresh_token");

    expect(cookie.value)
      .toBe("abc==");
  });

  it("parses HttpOnly and Secure flags", () => {
    const cookie = parseSetCookie(
      "session=abc; HttpOnly; Secure"
    );

    expect(cookie.httpOnly).toBe(true);
    expect(cookie.secure).toBe(true);
  });

  it("parses case-insensitive attributes", () => {
    const cookie = parseSetCookie(
      "session=abc; HTTPONLY; secure; SameSite=Lax"
    );

    expect(cookie.httpOnly).toBe(true);
    expect(cookie.secure).toBe(true);
    expect(cookie.sameSite).toBe("lax");
  });

  it("parses path and domain", () => {
    const cookie = parseSetCookie(
      "session=abc; Path=/api/auth; Domain=example.com"
    );

    expect(cookie.path).toBe("/api/auth");
    expect(cookie.domain).toBe("example.com");
  });

  it("parses Max-Age", () => {
    expect(parseSetCookie(
      "session=abc; Max-Age=3600"
    ).maxAge).toBe(3600);
  });

  it("parses Expires with a comma", () => {
    const expires =
      "Thu, 01 Jan 1970 00:00:00 GMT";

    expect(parseSetCookie(
      "session=abc; Expires=" + expires
    ).expires).toBe(expires);
  });

  it("preserves empty cookie values", () => {
    expect(parseSetCookie(
      "session=; Path=/"
    ).value).toBe("");
  });

  it("handles absent optional attributes", () => {
    const cookie = parseSetCookie(
      "session=abc"
    );

    expect(cookie.httpOnly).toBe(false);
    expect(cookie.secure).toBe(false);
    expect(cookie.sameSite).toBeNull();
    expect(cookie.path).toBeNull();
    expect(cookie.maxAge).toBeNull();
  });

  it("rejects malformed cookie headers", () => {
    expect(() =>
      parseSetCookie("invalid")
    ).toThrow("Invalid Set-Cookie header");
  });

  it("finds the requested response cookie", () => {
    const response = fakeResponse({}, [
      "other=123",
      "refresh_token=abc; HttpOnly"
    ]);

    expect(findResponseCookie(
      response,
      COOKIE_NAME
    ).value).toBe("abc");
  });

  it("rejects missing response cookies", () => {
    expect(() => findResponseCookie(
      fakeResponse(),
      COOKIE_NAME
    )).toThrow(
      "Expected exactly one matching cookie"
    );
  });

  it("rejects ambiguous duplicate cookies", () => {
    expect(() => findResponseCookie(
      fakeResponse({}, [
        "refresh_token=a",
        "refresh_token=b"
      ]),
      COOKIE_NAME
    )).toThrow(
      "Expected exactly one matching cookie"
    );
  });

  it("builds a cookie request header without attributes", () => {
    expect(toCookieRequestHeader(
      parseSetCookie(
        "session=abc; HttpOnly; Secure; Path=/"
      )
    )).toBe("session=abc");
  });

  it("rejects unsafe cookie header values", () => {
    const cookie = {
      ...parseSetCookie("session=abc"),
      value: "abc\r\nInjected: value"
    };

    expect(() =>
      toCookieRequestHeader(cookie)
    ).toThrow(
      "Unsafe cookie request value"
    );
  });

  it("detects Max-Age zero", () => {
    expect(isCookieExpired(
      parseSetCookie(
        "session=; Max-Age=0"
      )
    )).toBe(true);
  });

  it("detects negative Max-Age", () => {
    expect(isCookieExpired(
      parseSetCookie(
        "session=; Max-Age=-1"
      )
    )).toBe(true);
  });

  it("detects an expired Expires date", () => {
    expect(isCookieExpired(
      parseSetCookie(
        "session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
      )
    )).toBe(true);
  });

  it("recognizes active cookies", () => {
    expect(isCookieExpired(
      parseSetCookie(
        "session=abc; Max-Age=3600"
      )
    )).toBe(false);
  });

  it("prioritizes Max-Age over Expires", () => {
    expect(isCookieExpired(
      parseSetCookie(
        "session=abc; Max-Age=3600; " +
        "Expires=Thu, 01 Jan 1970 00:00:00 GMT"
      )
    )).toBe(false);
  });

  it("handles session cookies", () => {
    expect(isCookieExpired(
      parseSetCookie("session=abc")
    )).toBe(false);
  });
});

describe("Access token helpers", () => {
  it("extracts a top-level access token", () => {
    expect(extractAccessToken(
      fakeResponse({
        accessToken: TOKEN_A
      })
    )).toBe(TOKEN_A);
  });

  it("extracts a nested access token", () => {
    expect(extractAccessToken(
      fakeResponse({
        data: {
          accessToken: TOKEN_A
        }
      })
    )).toBe(TOKEN_A);
  });

  it("rejects missing tokens", () => {
    expect(() =>
      extractAccessToken(fakeResponse())
    ).toThrow(
      "Missing or invalid access token"
    );
  });

  it("rejects malformed tokens", () => {
    expect(() => extractAccessToken(
      fakeResponse({
        accessToken: "invalid"
      })
    )).toThrow(
      "Missing or invalid access token"
    );
  });
});

describe("Authentication HTTP helpers", () => {
  it("logs in a fixture user", async () => {
    const result = await loginTestUser(
      createAuthProbeClient(),
      createUserFixture()
    );

    expect(result.response.status).toBe(200);
    expect(result.accessToken).toBe(TOKEN_A);
  });

  it("extracts a login response cookie", async () => {
    const result = await loginTestUser(
      createAuthProbeClient(),
      createUserFixture()
    );

    const cookie = findResponseCookie(
      result.response,
      COOKIE_NAME
    );

    expect(cookie.value).toBe("refresh-a");
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.path).toBe("/api/auth");
  });

  it("refreshes with the existing cookie agent", async () => {
    const client = createAuthProbeClient();

    await loginTestUser(
      client,
      createUserFixture()
    );

    const result =
      await refreshTestSession(client);

    expect(result.accessToken).toBe(TOKEN_B);
  });

  it("captures a rotated refresh cookie", async () => {
    const client = createAuthProbeClient();

    await loginTestUser(
      client,
      createUserFixture()
    );

    const result =
      await refreshTestSession(client);

    expect(findResponseCookie(
      result.response,
      COOKIE_NAME
    ).value).toBe("refresh-b");
  });

  it("supports explicit refresh cookie replay", async () => {
    const client = createAuthProbeClient();

    const login = await loginTestUser(
      client,
      createUserFixture()
    );

    const cookie = findResponseCookie(
      login.response,
      COOKIE_NAME
    );

    const result = await refreshTestSession(
      createAuthProbeClient(),
      cookie
    );

    expect(result.accessToken).toBe(TOKEN_B);
  });

  it("rejects refresh without a cookie", async () => {
    await expect(
      refreshTestSession(
        createAuthProbeClient()
      )
    ).rejects.toThrow(
      /^Test refresh failed: HTTP 401$/
    );
  });

  it("sanitizes login failure messages", async () => {
    await expect(
      loginTestUser(
        createAuthProbeClient(),
        createUserFixture({
          password: "invalid"
        })
      )
    ).rejects.toThrow(
      /^Test login failed: HTTP 401$/
    );
  });

  it("detects logout cookie expiration", async () => {
    const client = createAuthProbeClient();

    await loginTestUser(
      client,
      createUserFixture()
    );

    const response =
      await logoutTestSession(client);

    expect(isCookieExpired(
      findResponseCookie(
        response,
        COOKIE_NAME
      )
    )).toBe(true);
  });

  it("removes the agent cookie after logout", async () => {
    const client = createAuthProbeClient();

    await loginTestUser(
      client,
      createUserFixture()
    );

    await logoutTestSession(client);

    const response = await client.get(
      "/api/auth/probe"
    );

    expect(response.body.cookie).toBeNull();
  });

  it("isolates independent login sessions", async () => {
    const first = createAuthProbeClient();
    const second = createAuthProbeClient();

    await loginTestUser(
      first,
      createUserFixture()
    );

    const response = await second.get(
      "/api/auth/probe"
    );

    expect(response.body.cookie).toBeNull();
  });
});
