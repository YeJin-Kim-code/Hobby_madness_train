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
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

import type {
  HttpTestClient
} from "../../helpers/http-client.helper";

describe("Invalid password login protection", () => {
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

  type Account =
    Awaited<ReturnType<typeof register>>;

  async function readSessions() {
    return runtime.getDataSource().query(
      "SELECT id, user_id FROM refresh_tokens ORDER BY id"
    );
  }

  async function readAccount(id: number) {
    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id, email, nickname, password, created_at " +
        "FROM users WHERE id = ?",
        [id]
      );

    expect(rows).toHaveLength(1);

    return rows[0];
  }

  async function rejectLogin(
    account: Account,
    password: string,
    client: HttpTestClient = runtime.createClient()
  ) {
    expect(
      password === account.fixture.password
    ).toBe(false);

    const response = await client.post(
      "/api/auth/login",
      {
        body: {
          email: account.fixture.email,
          password
        }
      }
    );

    expect(response.status).toBe(401);

    expect(response.body).toMatchObject({
      success: false,
      code: "INVALID_CREDENTIALS"
    });

    expect(
      typeof response.body.message === "string" &&
      response.body.message.length > 0
    ).toBe(true);

    expect(response.body)
      .not.toHaveProperty("data");

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.body)
      .not.toHaveProperty("refreshToken");

    expect(response.headers["set-cookie"])
      .toBeUndefined();

    const stored = await readAccount(account.id);

    for (const secret of [
      password,
      account.fixture.password,
      stored.password
    ]) {
      expect(
        typeof secret === "string" &&
        secret.length > 0
      ).toBe(true);

      expect(
        response.text.includes(secret)
      ).toBe(false);
    }

    return response;
  }

  async function expectNoSessions() {
    expect(
      await readSessions()
    ).toHaveLength(0);
  }

  async function login(account: Account) {
    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/login",
      {
        body: {
          email: account.fixture.email,
          password: account.fixture.password
        }
      }
    );

    expect(response.status).toBe(200);

    return {
      client,
      accessToken: extractAccessToken(response)
    };
  }

  it("rejects an incorrect password", async () => {
    const account = await register();

    await rejectLogin(
      account,
      account.fixture.password + "wrong"
    );

    await expectNoSessions();

    console.log("PASS: Incorrect password rejected");
  });

  it("rejects password case changes", async () => {
    const account = await register(
      createUserFixture({
        password: "CaseSensitive123!"
      })
    );

    await rejectLogin(
      account,
      account.fixture.password.toLowerCase()
    );

    await expectNoSessions();

    console.log("PASS: Password case sensitivity");
  });

  it("rejects added leading and trailing spaces", async () => {
    const account = await register();

    await rejectLogin(
      account,
      "  " + account.fixture.password + "  "
    );

    await expectNoSessions();

    console.log("PASS: Added password spaces rejected");
  });

  it("rejects a trimmed version of a password containing spaces", async () => {
    const account = await register(
      createUserFixture({
        password: "  Secret123!  "
      })
    );

    await rejectLogin(
      account,
      account.fixture.password.trim()
    );

    await expectNoSessions();

    console.log("PASS: Password trimming rejected");
  });

  it("rejects another registered user's password", async () => {
    const first = await register();
    const second = await register();

    await rejectLogin(
      first,
      second.fixture.password
    );

    await expectNoSessions();

    console.log("PASS: Cross-account password rejected");
  });

  it("does not modify the existing account after failed login", async () => {
    const account = await register();

    const before = await readAccount(account.id);

    await rejectLogin(
      account,
      account.fixture.password + "wrong"
    );

    const after = await readAccount(account.id);

    const unchanged =
      before.id === after.id &&
      before.email === after.email &&
      before.nickname === after.nickname &&
      before.password === after.password &&
      String(before.created_at) ===
        String(after.created_at);

    expect(unchanged).toBe(true);

    await expectNoSessions();

    console.log("PASS: Account data preserved");
  });

  it("allows valid login after failed password attempts", async () => {
    const account = await register();

    for (let index = 0; index < 3; index++) {
      await rejectLogin(
        account,
        "InvalidPassword" + index
      );
    }

    await expectNoSessions();

    const result = await login(account);

    const sessions = await readSessions();

    expect(sessions).toHaveLength(1);

    expect(
      Number(sessions[0].user_id)
    ).toBe(account.id);

    const page = await result.client.get(
      "/api/mypage",
      {
        accessToken: result.accessToken
      }
    );

    expect(page.status).toBe(200);

    console.log("PASS: Valid login recovery");
  });

  it("preserves existing valid sessions after a failed login", async () => {
    const account = await register();

    const result = await login(account);

    const before = await readSessions();

    expect(before).toHaveLength(1);

    await rejectLogin(
      account,
      account.fixture.password + "wrong"
    );

    const after = await readSessions();

    expect(after).toEqual(before);

    const page = await result.client.get(
      "/api/mypage",
      {
        accessToken: result.accessToken
      }
    );

    expect(page.status).toBe(200);

    console.log("PASS: Existing authenticated session preserved");
  });

  it("does not authorize a client after failed login", async () => {
    const account = await register();
    const client = runtime.createClient();

    await rejectLogin(
      account,
      account.fixture.password + "wrong",
      client
    );

    const page = await client.get(
      "/api/mypage"
    );

    expect(page.status).toBe(401);

    await expectNoSessions();

    console.log("PASS: Failed login cannot access protected API");
  });
});
