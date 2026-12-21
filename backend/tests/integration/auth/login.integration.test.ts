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
  readSetCookieHeaders
} from "../../helpers/auth-cookie.helper";

describe("Real application login", () => {
  const runtime = useRealTestApplication();

  async function register(
    fixture = createUserFixture()
  ) {
    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(response.status).toBe(201);

    return {
      fixture,
      id: Number(response.body.data.id)
    };
  }

  async function login(
    account: Awaited<ReturnType<typeof register>>,
    email = account.fixture.email
  ) {
    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/login",
      {
        body: {
          email,
          password: account.fixture.password
        }
      }
    );

    expect(response.status).toBe(200);

    const accessToken =
      extractAccessToken(response);

    return {
      client,
      response,
      accessToken
    };
  }

  async function readSessions() {
    return runtime.getDataSource().query(
      "SELECT user_id FROM refresh_tokens"
    );
  }

  it("logs in with valid registered credentials", async () => {
    const account = await register();
    const result = await login(account);

    const body = result.response.body;

    expect(result.response.status).toBe(200);

    expect(
      typeof body.message === "string" &&
      body.message.length > 0
    ).toBe(true);

    expect(
      typeof body.data?.accessToken === "string"
    ).toBe(true);

    expect(
      body.data.accessToken === result.accessToken
    ).toBe(true);

    expect(body.data.user).toMatchObject({
      id: account.id,
      email: account.fixture.email,
      nickname: account.fixture.nickname
    });

    expect(
      Object.keys(body.data.user).sort()
    ).toEqual(
      ["id", "email", "nickname"].sort()
    );

    expect(
      Object.prototype.hasOwnProperty.call(
        body,
        "success"
      )
    ).toBe(false);

    expect(
      Object.prototype.hasOwnProperty.call(
        body,
        "code"
      )
    ).toBe(false);

    console.log("PASS: Login response contract");
    console.log("PASS: Registered user identity matches");

    expect(
      result.accessToken.split(".").length
    ).toBe(3);

    expect(
      result.accessToken.length > 0
    ).toBe(true);

    console.log("PASS: Valid credentials accepted");
    console.log("PASS: Access token issued");
  });

  it("issues a refresh session cookie", async () => {
    const account = await register();
    const result = await login(account);

    const cookies = readSetCookieHeaders(
      result.response
    );

    expect(cookies.length > 0)
      .toBe(true);

    expect(
      cookies.some(
        cookie =>
          /^[^=;]+=[^;]+/.test(cookie)
      )
    ).toBe(true);

    console.log("PASS: Session cookie issued");
  });

  it("persists the login session for the correct user", async () => {
    const account = await register();

    const before = await readSessions();

    expect(before).toHaveLength(0);

    await login(account);

    const after = await readSessions();

    expect(after).toHaveLength(1);

    expect(
      Number(after[0].user_id)
    ).toBe(account.id);

    console.log("PASS: Session persisted for correct user");
  });

  it("allows protected API access with the issued token", async () => {
    const account = await register();
    const result = await login(account);

    const response = await result.client.get(
      "/api/mypage",
      {
        accessToken: result.accessToken
      }
    );

    expect(response.status).toBe(200);

    console.log("PASS: Protected API access");
  });

  it("creates independent sessions for different users", async () => {
    const first = await register();
    const second = await register();

    const firstLogin = await login(first);
    const secondLogin = await login(second);

    expect(
      firstLogin.accessToken ===
      secondLogin.accessToken
    ).toBe(false);

    const sessions = await readSessions();

    expect(sessions).toHaveLength(2);

    expect(
      sessions.map(
        (row: { user_id: number | string }) =>
          Number(row.user_id)
      ).sort((a: number, b: number) => a - b)
    ).toEqual(
      [first.id, second.id]
        .sort((a, b) => a - b)
    );

    const firstPage = await firstLogin.client.get(
      "/api/mypage",
      {
        accessToken: firstLogin.accessToken
      }
    );

    const secondPage = await secondLogin.client.get(
      "/api/mypage",
      {
        accessToken: secondLogin.accessToken
      }
    );

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);

    console.log("PASS: Independent user sessions");
  });

  it("normalizes surrounding email whitespace", async () => {
    const account = await register();

    const result = await login(
      account,
      "  " + account.fixture.email + "  "
    );

    expect(result.response.status).toBe(200);

    const sessions = await readSessions();

    expect(sessions).toHaveLength(1);

    expect(
      Number(sessions[0].user_id)
    ).toBe(account.id);

    console.log("PASS: Login email normalization");
  });

  it("accepts the original password containing spaces", async () => {
    const account = await register(
      createUserFixture({
        password: "  secret123  "
      })
    );

    const result = await login(account);

    expect(result.response.status).toBe(200);

    const response = await result.client.get(
      "/api/mypage",
      {
        accessToken: result.accessToken
      }
    );

    expect(response.status).toBe(200);

    console.log("PASS: Original password spaces preserved");
  });

  it("never exposes plaintext passwords or stored hashes", async () => {
    const account = await register();
    const result = await login(account);

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT password FROM users WHERE id = ?",
        [account.id]
      );

    expect(rows).toHaveLength(1);

    const hash: unknown = rows[0].password;

    if (typeof hash !== "string") {
      throw new Error("Stored password hash missing");
    }

    expect(
      result.response.text.includes(
        account.fixture.password
      )
    ).toBe(false);

    expect(
      result.response.text.includes(hash)
    ).toBe(false);

    function hasCredentialField(
      value: unknown
    ): boolean {
      if (
        value === null ||
        typeof value !== "object"
      ) {
        return false;
      }

      return Object.entries(value).some(
        ([key, nested]) =>
          /^(password|passwordHash|password_hash)$/i
            .test(key) ||
          hasCredentialField(nested)
      );
    }

    expect(
      hasCredentialField(result.response.body)
    ).toBe(false);

    console.log("PASS: Login response excludes passwords");
  });
});
