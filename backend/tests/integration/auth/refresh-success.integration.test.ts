import {
  describe,
  expect,
  it
} from "vitest";

import {
  createRequire
} from "node:module";

import path from "node:path";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken,
  findResponseCookie,
  toCookieRequestHeader
} from "../../helpers/auth-cookie.helper";

describe("Successful refresh token authentication", () => {
  const runtime = useRealTestApplication();

  const nativeRequire = createRequire(
    path.resolve("package.json")
  );

  const jwt = nativeRequire(
    "jsonwebtoken"
  ) as typeof import("jsonwebtoken");

  async function issueCredentials() {
    const fixture = createUserFixture();

    const client = runtime.createClient();

    const signup = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(signup.status).toBe(201);

    const login = await client.post(
      "/api/auth/login",
      {
        body: {
          email: fixture.email,
          password: fixture.password
        }
      }
    );

    expect(login.status).toBe(200);

    return {
      fixture,
      client,
      userId: Number(signup.body.data.id),
      accessToken: extractAccessToken(login),
      cookie: findResponseCookie(
        login,
        "refreshToken"
      )
    };
  }

  function verifyToken(token: string) {
    const secret = process.env.JWT_SECRET;
    const issuer = process.env.JWT_ISSUER;
    const audience = process.env.JWT_AUDIENCE;

    if (
      process.env.NODE_ENV !== "test" ||
      runtime.getDataSource().options.database !==
        "hobbystamp_test" ||
      !secret ||
      issuer !== "hobbystamp-integration-test" ||
      audience !== "hobbystamp-test-client"
    ) {
      throw new Error("Unsafe JWT test environment");
    }

    const claims = jwt.verify(
      token,
      secret,
      {
        algorithms: ["HS256"],
        issuer,
        audience
      }
    );

    if (typeof claims === "string") {
      throw new Error("Unexpected JWT payload");
    }

    return claims;
  }

  async function refresh(
    session: Awaited<
      ReturnType<typeof issueCredentials>
    >
  ) {
    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: toCookieRequestHeader(
            session.cookie
          )
        }
      }
    );

    expect(response.status).toBe(200);

    return {
      response,
      accessToken: extractAccessToken(response),
      cookie: findResponseCookie(
        response,
        "refreshToken"
      )
    };
  }

  async function expectProtectedAccess(
    token: string,
    endpoint = "/api/mypage"
  ) {
    const response = await runtime.createClient().get(
      endpoint,
      { accessToken: token }
    );

    expect(response.status).toBe(200);

    return response;
  }

  it("refreshes a valid session without an access token", async () => {
    const session = await issueCredentials();

    const result = await refresh(session);

    expect(result.response.status).toBe(200);

    expect(
      result.accessToken.split(".")
    ).toHaveLength(3);

    console.log("PASS: Valid refresh without bearer token");
  });

  it("returns the expected refresh response contract", async () => {
    const session = await issueCredentials();

    const result = await refresh(session);

    expect(
      result.response.body.data.accessToken
    ).toBe(result.accessToken);

    expect(result.response.body)
      .not.toHaveProperty("refreshToken");

    expect(result.response.body.data)
      .not.toHaveProperty("refreshToken");

    expect(
      result.response.text.includes(
        session.cookie.value
      )
    ).toBe(false);

    expect(
      result.response.text.includes(
        result.cookie.value
      )
    ).toBe(false);

    console.log("PASS: Refresh response contract");
  });

  it("issues a correctly signed access token", async () => {
    const session = await issueCredentials();

    const result = await refresh(session);

    const claims = verifyToken(
      result.accessToken
    );

    expect(claims.tokenType).toBe("access");

    expect(claims.iss)
      .toBe(process.env.JWT_ISSUER);

    expect(claims.aud)
      .toBe(process.env.JWT_AUDIENCE);

    console.log("PASS: Refreshed JWT signature and claims");
  });

  it("preserves the authenticated user identity", async () => {
    const session = await issueCredentials();

    const result = await refresh(session);

    const claims = verifyToken(
      result.accessToken
    );

    expect(claims.userId)
      .toBe(session.userId);

    expect(claims.sub)
      .toBe(String(session.userId));

    expect(claims.email)
      .toBe(session.fixture.email);

    console.log("PASS: Refreshed token identity");
  });

  it("issues a fresh fifteen-minute access token lifetime", async () => {
    const session = await issueCredentials();

    const before = Math.floor(
      Date.now() / 1000
    );

    const result = await refresh(session);

    const after = Math.floor(
      Date.now() / 1000
    );

    const claims = verifyToken(
      result.accessToken
    );

    if (
      typeof claims.iat !== "number" ||
      typeof claims.exp !== "number"
    ) {
      throw new Error("Missing JWT timestamps");
    }

    expect(claims.iat)
      .toBeGreaterThanOrEqual(before);

    expect(claims.iat)
      .toBeLessThanOrEqual(after);

    expect(claims.exp - claims.iat)
      .toBe(900);

    console.log("PASS: Refreshed access token TTL");
  });

  it.each([
    "/api/mypage",
    "/api/dashboard",
    "/api/hobbies",
    "/api/hobby-records",
    "/api/stamps"
  ])(
    "accepts the refreshed access token at %s",
    async (endpoint) => {
      const session = await issueCredentials();

      const result = await refresh(session);

      await expectProtectedAccess(
        result.accessToken,
        endpoint
      );

      console.log(
        "PASS: Refreshed authentication at " + endpoint
      );
    }
  );

  it("issues a protected refresh cookie", async () => {
    const session = await issueCredentials();

    const result = await refresh(session);

    expect(result.cookie.name)
      .toBe("refreshToken");

    expect(result.cookie.httpOnly)
      .toBe(true);

    expect(result.cookie.sameSite)
      .toBe("strict");

    expect(result.cookie.path)
      .toBe("/api/auth");

    expect(result.cookie.secure)
      .toBe(false);

    expect(result.cookie.domain)
      .toBeNull();

    expect(result.cookie.value.length)
      .toBeGreaterThan(0);

    console.log("PASS: Refresh cookie security");
  });

  it("prevents caching of refresh responses", async () => {
    const session = await issueCredentials();

    const result = await refresh(session);

    expect(
      String(
        result.response.headers["cache-control"]
      )
    ).toContain("no-store");

    console.log("PASS: Refresh response cache prevention");
  });

  it("refreshes independent user sessions correctly", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const firstResult = await refresh(first);
    const secondResult = await refresh(second);

    const firstClaims = verifyToken(
      firstResult.accessToken
    );

    const secondClaims = verifyToken(
      secondResult.accessToken
    );

    expect(firstClaims.userId)
      .toBe(first.userId);

    expect(secondClaims.userId)
      .toBe(second.userId);

    expect(firstClaims.userId)
      .not.toBe(secondClaims.userId);

    await expectProtectedAccess(
      firstResult.accessToken
    );

    await expectProtectedAccess(
      secondResult.accessToken
    );

    console.log("PASS: Independent refreshed identities");
  });

  it("restores access after a correctly signed access token expires", async () => {
    const session = await issueCredentials();

    verifyToken(session.accessToken);

    const secret = process.env.JWT_SECRET;
    const issuer = process.env.JWT_ISSUER;
    const audience = process.env.JWT_AUDIENCE;

    if (!secret || !issuer || !audience) {
      throw new Error("Missing test JWT configuration");
    }

    const now = Math.floor(
      Date.now() / 1000
    );

    const expired = jwt.sign(
      {
        userId: session.userId,
        email: session.fixture.email,
        tokenType: "access",
        iat: now - 960,
        exp: now - 60
      },
      secret,
      {
        algorithm: "HS256",
        issuer,
        audience,
        subject: String(session.userId)
      }
    );

    const client = runtime.createClient();

    const rejected = await client.get(
      "/api/mypage",
      { accessToken: expired }
    );

    expect(rejected.status).toBe(401);

    expect(rejected.body.code)
      .toBe("INVALID_TOKEN");

    const result = await refresh(session);

    await expectProtectedAccess(
      result.accessToken
    );

    console.log("PASS: Expired access token recovery");
  });
});
