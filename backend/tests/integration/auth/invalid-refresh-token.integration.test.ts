import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import {
  describe,
  expect,
  it
} from "vitest";

import {
  createHash,
  randomBytes
} from "node:crypto";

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

describe("Expired and forged refresh token protection", () => {
  const runtime = useRealTestApplication();

  type SessionRow = Record<string, unknown>;

  function digest(token: string): string {
    return createHash("sha256")
      .update(token)
      .digest("hex");
  }

  async function readSessions(
    userId: number
  ): Promise<SessionRow[]> {
    return runtime.getDataSource().query(
      "SELECT * FROM refresh_tokens WHERE user_id = ? ORDER BY id",
      [userId]
    );
  }

  async function readAllSessions(): Promise<SessionRow[]> {
    return runtime.getDataSource().query(
      "SELECT * FROM refresh_tokens ORDER BY id"
    );
  }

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
      userId: Number(signup.body.data.id),
      accessToken: extractAccessToken(login),
      refreshToken: findResponseCookie(
        login,
        "refreshToken"
      ).value
    };
  }

  async function expireToken(
    userId: number,
    token: string,
    daysAgo: number
  ) {
    const source = runtime.getDataSource();

    expect(process.env.NODE_ENV).toBe("test");

    const identity = await source.query(
      "SELECT DATABASE() AS databaseName, CURRENT_USER() AS accountName"
    );

    expect(identity).toHaveLength(1);

    expect(identity[0].databaseName)
      .toBe("hobbystamp_test");

    expect(getAllowedTestDatabaseAccounts(loadTestEnvironment())).toContain(identity[0].accountName);

    expect(Number.isInteger(daysAgo)).toBe(true);
    expect(daysAgo).toBeGreaterThanOrEqual(1);
    expect(daysAgo).toBeLessThanOrEqual(30);

    const before = await readSessions(userId);

    expect(
      before.filter(
        row => row.token_hash === digest(token)
      )
    ).toHaveLength(1);

    const result = await source.query(
      "UPDATE refresh_tokens " +
      "SET expires_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY) " +
      "WHERE user_id = ? AND token_hash = ?",
      [daysAgo, userId, digest(token)]
    );

    expect(Number(result.affectedRows)).toBe(1);

    const verification = await source.query(
      "SELECT expires_at < UTC_TIMESTAMP(3) AS expired " +
      "FROM refresh_tokens WHERE user_id = ? AND token_hash = ?",
      [userId, digest(token)]
    );

    expect(verification).toHaveLength(1);

    expect(Number(verification[0].expired))
      .toBe(1);
  }

  async function refresh(token: string) {
    return runtime.createClient().post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: "refreshToken=" +
            encodeURIComponent(token)
        }
      }
    );
  }

  async function rejectToken(token: string) {
    const response = await refresh(token);

    expect(response.status).toBe(401);

    expect(response.body.success).toBe(false);

    expect(response.body)
      .not.toHaveProperty("data");

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.body)
      .not.toHaveProperty("refreshToken");

    expect(
      String(response.headers["cache-control"])
    ).toContain("no-store");

    if (token.length >= 16) {
      expect(
        response.text.includes(token)
      ).toBe(false);
    }

    const headers = response.headers["set-cookie"];

    if (headers) {
      const cookie = findResponseCookie(
        response,
        "refreshToken"
      );

      const expired =
        (
          typeof cookie.maxAge === "number" &&
          cookie.maxAge <= 0
        ) ||
        (
          cookie.expires !== null &&
          cookie.expires !== undefined &&
          new Date(
            String(cookie.expires)
          ).getTime() <= Date.now()
        );

      expect(expired).toBe(true);
    }

    return response;
  }

  async function expectNoSessionChanges(
    before: SessionRow[]
  ) {
    const after = await readAllSessions();

    expect(
      JSON.stringify(after) ===
      JSON.stringify(before)
    ).toBe(true);
  }

  it.each([1, 7, 30])(
    "rejects a refresh token expired %i days ago",
    async (daysAgo) => {
      const initial = await issueCredentials();

      await expireToken(
        initial.userId,
        initial.refreshToken,
        daysAgo
      );

      await rejectToken(initial.refreshToken);

      const rows = await readSessions(
        initial.userId
      );

      expect(rows).toHaveLength(1);

      expect(rows[0]?.token_hash)
        .toBe(digest(initial.refreshToken));

      console.log(
        "PASS: Expired refresh token rejected: " +
        daysAgo + " days"
      );
    }
  );

  it("rejects an unknown random refresh token", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    const unknown = randomBytes(32)
      .toString("hex");

    expect(unknown)
      .not.toBe(initial.refreshToken);

    await rejectToken(unknown);

    await expectNoSessionChanges(before);

    console.log("PASS: Unknown token rejected");
  });

  it("rejects a modified refresh credential", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    const first =
      initial.refreshToken[0] === "a"
        ? "b"
        : "a";

    const modified =
      first + initial.refreshToken.slice(1);

    expect(modified)
      .not.toBe(initial.refreshToken);

    await rejectToken(modified);

    await expectNoSessionChanges(before);

    console.log("PASS: Modified credential rejected");
  });

  it("rejects a truncated refresh credential", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    await rejectToken(
      initial.refreshToken.slice(0, -1)
    );

    await expectNoSessionChanges(before);

    console.log("PASS: Truncated credential rejected");
  });

  it("rejects an extended refresh credential", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    await rejectToken(
      initial.refreshToken + "a"
    );

    await expectNoSessionChanges(before);

    console.log("PASS: Extended credential rejected");
  });

  it("rejects a stored SHA-256 digest as a credential", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    await rejectToken(
      digest(initial.refreshToken)
    );

    await expectNoSessionChanges(before);

    console.log("PASS: Stored hash cannot authenticate");
  });

  it("rejects an access token as a refresh credential", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    await rejectToken(initial.accessToken);

    await expectNoSessionChanges(before);

    console.log("PASS: Access and refresh token separation");
  });

  it.each([
    "invalid-token",
    "null",
    "undefined",
    "a",
    "not.a.refresh.token"
  ])(
    "rejects malformed refresh credential: %s",
    async (token) => {
      const before = await readAllSessions();

      await rejectToken(token);

      await expectNoSessionChanges(before);

      console.log("PASS: Malformed token rejected");
    }
  );

  it("preserves legitimate sessions after forged requests", async () => {
    const initial = await issueCredentials();

    const before = await readAllSessions();

    for (let index = 0; index < 3; index++) {
      await rejectToken(
        randomBytes(32).toString("hex")
      );
    }

    await expectNoSessionChanges(before);

    const valid = await refresh(
      initial.refreshToken
    );

    expect(valid.status).toBe(200);

    const accessToken = extractAccessToken(valid);

    const protectedResponse =
      await runtime.createClient().get(
        "/api/mypage",
        { accessToken }
      );

    expect(protectedResponse.status).toBe(200);

    console.log("PASS: Legitimate session preserved");
  });

  it("preserves another user after expired token rejection", async () => {
    const expired = await issueCredentials();
    const valid = await issueCredentials();

    await expireToken(
      expired.userId,
      expired.refreshToken,
      1
    );

    const before = await readSessions(
      valid.userId
    );

    await rejectToken(expired.refreshToken);

    const after = await readSessions(
      valid.userId
    );

    expect(
      JSON.stringify(after) ===
      JSON.stringify(before)
    ).toBe(true);

    const response = await refresh(
      valid.refreshToken
    );

    expect(response.status).toBe(200);

    console.log("PASS: Other user session preserved");
  });

  it("allows fresh login after refresh expiration", async () => {
    const initial = await issueCredentials();

    await expireToken(
      initial.userId,
      initial.refreshToken,
      1
    );

    await rejectToken(initial.refreshToken);

    const login = await runtime.createClient().post(
      "/api/auth/login",
      {
        body: {
          email: initial.fixture.email,
          password: initial.fixture.password
        }
      }
    );

    expect(login.status).toBe(200);

    const fresh = findResponseCookie(
      login,
      "refreshToken"
    ).value;

    expect(fresh)
      .not.toBe(initial.refreshToken);

    await rejectToken(initial.refreshToken);

    const valid = await refresh(fresh);

    expect(valid.status).toBe(200);

    console.log("PASS: Fresh login after expiration");
  });

  it("does not disclose stored credentials on expiration", async () => {
    const initial = await issueCredentials();

    await expireToken(
      initial.userId,
      initial.refreshToken,
      1
    );

    const response = await rejectToken(
      initial.refreshToken
    );

    for (const secret of [
      initial.refreshToken,
      digest(initial.refreshToken),
      initial.accessToken
    ]) {
      expect(
        response.text.includes(secret)
      ).toBe(false);
    }

    console.log("PASS: Expiration response disclosure prevented");
  });
});
