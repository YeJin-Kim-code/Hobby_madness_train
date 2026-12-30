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

describe("Unknown account login protection", () => {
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

  async function countUsers() {
    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT COUNT(*) AS total FROM users"
      );

    return Number(rows[0].total);
  }

  async function readSessions() {
    return runtime.getDataSource().query(
      "SELECT id, user_id, revoked_at " +
      "FROM refresh_tokens ORDER BY id"
    );
  }

  async function rejectLogin(
    email: string,
    password: string,
    client: HttpTestClient = runtime.createClient()
  ) {
    const response = await client.post(
      "/api/auth/login",
      {
        body: { email, password }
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

    expect(
      response.text.includes(password)
    ).toBe(false);

    expect(
      response.text.includes(email.trim())
    ).toBe(false);

    return response;
  }

  async function expectNoSessions() {
    expect(
      await readSessions()
    ).toHaveLength(0);
  }

  it("rejects login when no accounts exist", async () => {
    expect(await countUsers()).toBe(0);

    const fixture = createUserFixture();

    await rejectLogin(
      fixture.email,
      fixture.password
    );

    expect(await countUsers()).toBe(0);

    await expectNoSessions();

    console.log("PASS: Unknown account rejected in empty database");
  });

  it("rejects unknown email when another account exists", async () => {
    await register();

    const unknown = createUserFixture();

    await rejectLogin(
      unknown.email,
      unknown.password
    );

    expect(await countUsers()).toBe(1);

    await expectNoSessions();

    console.log("PASS: Unknown email rejected");
  });

  it("rejects unknown email with an existing user's password", async () => {
    const account = await register();
    const unknown = createUserFixture();

    await rejectLogin(
      unknown.email,
      account.fixture.password
    );

    expect(await countUsers()).toBe(1);

    await expectNoSessions();

    console.log("PASS: Existing password cannot authorize unknown account");
  });

  it("rejects unknown email after whitespace normalization", async () => {
    const unknown = createUserFixture();

    await rejectLogin(
      "  " + unknown.email + "  ",
      unknown.password
    );

    expect(await countUsers()).toBe(0);

    await expectNoSessions();

    console.log("PASS: Normalized unknown email rejected");
  });

  it("returns the same public error contract for unknown email and wrong password", async () => {
    const account = await register();
    const unknown = createUserFixture();

    const password =
      account.fixture.password + "wrong";

    const missingResponse = await rejectLogin(
      unknown.email,
      password
    );

    const wrongResponse = await rejectLogin(
      account.fixture.email,
      password
    );

    expect(missingResponse.status)
      .toBe(wrongResponse.status);

    const {
      requestId: missingRequestId,
      ...missingBody
    } = missingResponse.body;

    const {
      requestId: wrongRequestId,
      ...wrongBody
    } = wrongResponse.body;

    expect(typeof missingRequestId)
      .toBe("string");

    expect(typeof wrongRequestId)
      .toBe("string");

    expect(missingRequestId)
      .not.toBe(wrongRequestId);

    expect(missingBody)
      .toEqual(wrongBody);

    expect(
      missingResponse.headers["content-type"]
    ).toBe(
      wrongResponse.headers["content-type"]
    );

    expect(
      missingResponse.headers["cache-control"]
    ).toBe(
      wrongResponse.headers["cache-control"]
    );

    await expectNoSessions();

    console.log("PASS: Account enumeration error contract protection");
  });

  it("does not create or modify user accounts", async () => {
    const account = await register();
    const unknown = createUserFixture();

    const source = runtime.getDataSource();

    const sql =
      "SELECT id, email, nickname, password, created_at " +
      "FROM users WHERE id = ?";

    const before = await source.query(
      sql,
      [account.id]
    );

    expect(before).toHaveLength(1);

    await rejectLogin(
      unknown.email,
      unknown.password
    );

    const after = await source.query(
      sql,
      [account.id]
    );

    expect(after).toHaveLength(1);

    const unchanged =
      before[0].id === after[0].id &&
      before[0].email === after[0].email &&
      before[0].nickname === after[0].nickname &&
      before[0].password === after[0].password &&
      String(before[0].created_at) ===
        String(after[0].created_at);

    expect(unchanged).toBe(true);

    expect(await countUsers()).toBe(1);

    await expectNoSessions();

    console.log("PASS: Existing user data preserved");
  });

  it("does not authorize unknown account clients", async () => {
    const client = runtime.createClient();
    const unknown = createUserFixture();

    await rejectLogin(
      unknown.email,
      unknown.password,
      client
    );

    const page = await client.get(
      "/api/mypage"
    );

    expect(page.status).toBe(401);

    await expectNoSessions();

    console.log("PASS: Protected API access denied");
  });

  it("allows valid login after unknown account failures", async () => {
    const account = await register();

    for (let index = 0; index < 3; index++) {
      const unknown = createUserFixture();

      await rejectLogin(
        unknown.email,
        unknown.password
      );
    }

    await expectNoSessions();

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

    const accessToken =
      extractAccessToken(response);

    const sessions = await readSessions();

    expect(sessions).toHaveLength(1);

    expect(
      Number(sessions[0].user_id)
    ).toBe(account.id);

    const page = await client.get(
      "/api/mypage",
      { accessToken }
    );

    expect(page.status).toBe(200);

    console.log("PASS: Valid login remains available");
  });

  it("preserves existing authenticated sessions", async () => {
    const account = await register();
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

    const accessToken =
      extractAccessToken(response);

    const before = await readSessions();

    expect(before).toHaveLength(1);

    expect(before[0].revoked_at).toBeNull();

    const unknown = createUserFixture();

    await rejectLogin(
      unknown.email,
      unknown.password
    );

    const after = await readSessions();

    expect(after).toEqual(before);

    const page = await client.get(
      "/api/mypage",
      { accessToken }
    );

    expect(page.status).toBe(200);

    console.log("PASS: Existing active session preserved");
  });
});
