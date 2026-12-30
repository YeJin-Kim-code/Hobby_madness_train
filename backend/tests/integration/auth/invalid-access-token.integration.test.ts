import {
  describe,
  expect,
  it
} from "vitest";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken,
  findResponseCookie
} from "../../helpers/auth-cookie.helper";

describe("Missing and malformed access token protection", () => {
  const runtime = useRealTestApplication();

  const protectedPaths = [
    "/api/mypage",
    "/api/dashboard",
    "/api/hobbies",
    "/api/hobby-records",
    "/api/stamps"
  ] as const;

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
      client,
      accessToken: extractAccessToken(login),
      refreshToken: findResponseCookie(
        login,
        "refreshToken"
      ).value
    };
  }

  async function readSessions() {
    const rows: Record<string, unknown>[] =
      await runtime.getDataSource().query(
        "SELECT * FROM refresh_tokens ORDER BY id"
      );

    return rows;
  }

  async function expectUnauthorized(
    path: string,
    headers: Record<string, string> = {}
  ) {
    const client = runtime.createClient();

    const response = await client.get(
      path,
      { headers }
    );

    expect(response.status).toBe(401);

    expect(response.body.success)
      .toBe(false);

    expect([
      "TOKEN_MISSING",
      "INVALID_TOKEN",
      "UNAUTHORIZED"
    ]).toContain(response.body.code);

    expect(response.body)
      .not.toHaveProperty("data");

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.headers["set-cookie"])
      .toBeUndefined();

    return response;
  }

  it.each(protectedPaths)(
    "rejects missing authorization at %s",
    async (path) => {
      await expectUnauthorized(path);

      expect(await readSessions())
        .toHaveLength(0);

      console.log(
        "PASS: Missing authorization rejected at " + path
      );
    }
  );

  const malformedHeaders = [
    ["empty header", ""],
    ["whitespace only", "   "],
    ["missing bearer token", "Bearer"],
    ["basic authentication", "Basic dGVzdDp0ZXN0"],
    ["unsupported scheme", "Token abc.def.ghi"],
    ["raw token without scheme", "abc.def.ghi"],
    ["single JWT segment", "Bearer abc"],
    ["two JWT segments", "Bearer abc.def"],
    ["four JWT segments", "Bearer abc.def.ghi.jkl"],
    ["empty JWT segment", "Bearer abc..ghi"],
    ["invalid JWT characters", "Bearer abc!.def.ghi"],
    ["extra token argument", "Bearer abc.def.ghi extra"],
    ["multiple bearer credentials", "Bearer abc.def.ghi, Bearer abc.def.ghi"],
    ["null token string", "Bearer null"],
    ["undefined token string", "Bearer undefined"],
    ["oversized token", "Bearer " + "a".repeat(4200)]
  ] as const;

  it.each(malformedHeaders)(
    "rejects malformed authorization: %s",
    async (label, header) => {
      await expectUnauthorized(
        "/api/mypage",
        { Authorization: header }
      );

      expect(await readSessions())
        .toHaveLength(0);

      console.log(
        "PASS: Malformed authorization rejected: " + label
      );
    }
  );

  it("does not accept a refresh cookie as access authentication", async () => {
    const session = await issueCredentials();

    const before = await readSessions();

    expect(before).toHaveLength(1);

    await expectUnauthorized(
      "/api/mypage",
      {
        Cookie: "refreshToken=" + session.refreshToken
      }
    );

    const after = await readSessions();

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    console.log(
      "PASS: Refresh cookie cannot replace access token"
    );
  });

  it("does not accept a refresh token in the bearer header", async () => {
    const session = await issueCredentials();

    await expectUnauthorized(
      "/api/mypage",
      {
        Authorization: "Bearer " + session.refreshToken
      }
    );

    const rows = await readSessions();

    expect(rows).toHaveLength(1);

    console.log(
      "PASS: Refresh token rejected as bearer credential"
    );
  });

  it("rejects a valid access token without the bearer scheme", async () => {
    const session = await issueCredentials();

    await expectUnauthorized(
      "/api/mypage",
      {
        Authorization: session.accessToken
      }
    );

    console.log(
      "PASS: Bearer scheme required"
    );
  });

  it("preserves valid sessions after malformed authentication attempts", async () => {
    const session = await issueCredentials();

    const before = await readSessions();

    expect(before).toHaveLength(1);

    await expectUnauthorized(
      "/api/mypage",
      { Authorization: "Bearer invalid" }
    );

    await expectUnauthorized(
      "/api/dashboard"
    );

    const after = await readSessions();

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    const valid = await runtime.createClient().get(
      "/api/mypage",
      {
        accessToken: session.accessToken
      }
    );

    expect(valid.status).toBe(200);

    console.log(
      "PASS: Valid session preserved after rejected requests"
    );
  });

  it("does not accept an access token supplied through query parameters", async () => {
    const session = await issueCredentials();

    const response = await runtime.createClient().get(
      "/api/mypage",
      {
        query: {
          accessToken: session.accessToken
        }
      }
    );

    expect(response.status).toBe(401);

    expect(response.body)
      .not.toHaveProperty("data");

    expect(
      response.text.includes(session.accessToken)
    ).toBe(false);

    console.log(
      "PASS: Query parameter authentication rejected"
    );
  });
});
