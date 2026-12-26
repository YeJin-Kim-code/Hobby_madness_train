import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { createRequire as createCleanupRequire } from "node:module";
import { resolve as resolveCleanupPath } from "node:path";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  createHash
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

describe("Session expiration and cleanup policy", () => {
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

  function activeRows(rows: SessionRow[]) {
    for (const row of rows) {
      expect(row).toHaveProperty("used_at");
      expect(row).toHaveProperty("revoked_at");
    }

    return rows.filter(
      row =>
        row.used_at === null &&
        row.revoked_at === null
    );
  }

  async function register() {
    const fixture = createUserFixture();

    const response =
      await runtime.createClient().post(
        "/api/auth/signup",
        { body: fixture }
      );

    expect(response.status).toBe(201);

    return {
      fixture,
      userId: Number(response.body.data.id)
    };
  }

  async function login(
    account: Awaited<ReturnType<typeof register>>
  ) {
    const response =
      await runtime.createClient().post(
        "/api/auth/login",
        {
          body: {
            email: account.fixture.email,
            password: account.fixture.password
          }
        }
      );

    expect(response.status).toBe(200);

    const cookie = findResponseCookie(
      response,
      "refreshToken"
    );

    return {
      ...account,
      accessToken: extractAccessToken(response),
      refreshToken: cookie.value,
      cookie
    };
  }

  async function issueCredentials() {
    return login(await register());
  }

  async function logout(
    account: Awaited<ReturnType<typeof login>>
  ) {
    return runtime.createClient().post(
      "/api/auth/logout",
      {
        accessToken: account.accessToken,
        headers: {
          Cookie: "refreshToken=" +
            encodeURIComponent(
              account.refreshToken
            )
        }
      }
    );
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

  async function rotate(
    account: Awaited<ReturnType<typeof login>>
  ) {
    const response = await refresh(
      account.refreshToken
    );

    expect(response.status).toBe(200);

    const cookie = findResponseCookie(
      response,
      "refreshToken"
    );

    expect(cookie.value)
      .not.toBe(account.refreshToken);

    return {
      ...account,
      accessToken: extractAccessToken(response),
      refreshToken: cookie.value,
      cookie
    };
  }

  async function expectRejected(token: string) {
    const response = await refresh(token);

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(response.body.code).toBe("INVALID_TOKEN");

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.body)
      .not.toHaveProperty("data.accessToken");

    const headers = response.headers["set-cookie"];

    const cookies = Array.isArray(headers)
      ? headers
      : headers
        ? [headers]
        : [];

    for (const header of cookies) {
      if (String(header).startsWith("refreshToken=")) {
        expect(
          String(header).split(";")[0]
        ).toBe("refreshToken=");
      }
    }

    return response;
  }

  async function logoutSuccessfully(
    account: Awaited<ReturnType<typeof login>>
  ) {
    const response = await logout(account);

    expect(response.status).toBe(200);
  }


  async function assertSafeDatabase() {
    expect(process.env.NODE_ENV).toBe("test");

    const rows = await runtime.getDataSource().query(
      "SELECT DATABASE() AS db, CURRENT_USER() AS account"
    );

    expect(rows[0]?.db).toBe("hobbystamp_test");

    expect(getAllowedTestDatabaseAccounts(loadTestEnvironment())).toContain(rows[0]?.account);
  }

  async function cleanup(batchSize?: number): Promise<number> {
    await assertSafeDatabase();

    const load = createCleanupRequire(
      resolveCleanupPath("package.json")
    );

    const module = load("./dist/services/refresh-token.service.js");

    const dataSource = runtime.getDataSource();

    expect(dataSource.isInitialized).toBe(true);

    expect(
      typeof module.RefreshTokenService
    ).toBe("function");

    const instance = new module.RefreshTokenService(
      dataSource
    );

    expect(
      typeof instance.cleanupExpiredTokens
    ).toBe("function");

    return batchSize === undefined
      ? await instance.cleanupExpiredTokens()
      : await instance.cleanupExpiredTokens(batchSize);
  }

  async function setExpiration(
    userId: number,
    token: string,
    date: Date
  ) {
    await assertSafeDatabase();

    expect(Number.isFinite(date.getTime())).toBe(true);

    const result = await runtime.getDataSource().query(
      "UPDATE refresh_tokens SET expires_at = ? " +
      "WHERE user_id = ? AND token_hash = ?",
      [date, userId, digest(token)]
    );

    expect(Number(result.affectedRows)).toBe(1);

    const rows = await readSessions(userId);

    const row = rows.find(
      row => row.token_hash === digest(token)
    );

    expect(row).toBeDefined();

    const storedExpiration = row?.expires_at;

    expect(storedExpiration).toBeInstanceOf(Date);

    if (!(storedExpiration instanceof Date)) {
      throw new Error("Expected hydrated expiration Date");
    }

    expect(
      storedExpiration.getTime()
    ).toBe(date.getTime());
  }

  async function expire(
    userId: number,
    token: string,
    daysAgo = 1
  ) {
    await setExpiration(
      userId,
      token,
      new Date(Date.now() - daysAgo * 86400000)
    );
  }

  it("deletes an expired unused refresh token", async () => {
    const account = await issueCredentials();

    await expire(account.userId, account.refreshToken);

    expect(await cleanup()).toBe(1);

    expect(
      await readSessions(account.userId)
    ).toHaveLength(0);
  });

  it("preserves an unexpired active token", async () => {
    const account = await issueCredentials();

    const before = await readSessions(account.userId);

    expect(await cleanup()).toBe(0);

    expect(
      await readSessions(account.userId)
    ).toEqual(before);

    expect(
      (await refresh(account.refreshToken)).status
    ).toBe(200);
  });

  it("deletes expired revoked tokens", async () => {
    const account = await issueCredentials();

    await logoutSuccessfully(account);

    await expire(account.userId, account.refreshToken);

    expect(await cleanup()).toBe(1);

    expect(
      await readSessions(account.userId)
    ).toHaveLength(0);
  });

  it("preserves revoked tokens until their expiration", async () => {
    const account = await issueCredentials();

    await logoutSuccessfully(account);

    const before = await readSessions(account.userId);

    expect(before[0]?.revoked_at).not.toBeNull();

    expect(await cleanup()).toBe(0);

    expect(
      await readSessions(account.userId)
    ).toEqual(before);

    await expectRejected(account.refreshToken);
  });

  it("preserves consumed tokens required for replay detection", async () => {
    const account = await issueCredentials();

    const replacement = await rotate(account);

    const before = await readSessions(account.userId);

    expect(before).toHaveLength(2);

    expect(await cleanup()).toBe(0);

    expect(
      await readSessions(account.userId)
    ).toEqual(before);

    await expectRejected(account.refreshToken);

    await expectRejected(replacement.refreshToken);

    const after = await readSessions(account.userId);

    expect(after).toHaveLength(2);

    expect(activeRows(after)).toHaveLength(0);
  });

  it("removes expired consumed tokens and descendants", async () => {
    const account = await issueCredentials();

    const replacement = await rotate(account);

    await expire(account.userId, account.refreshToken);

    await expire(account.userId, replacement.refreshToken);

    expect(await cleanup()).toBe(2);

    expect(
      await readSessions(account.userId)
    ).toHaveLength(0);

    await expectRejected(account.refreshToken);

    await expectRejected(replacement.refreshToken);
  });

  it("distinguishes expired and future expiration timestamps", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const cutoff = Date.now();

    await setExpiration(
      first.userId,
      first.refreshToken,
      new Date(cutoff - 1000)
    );

    await setExpiration(
      second.userId,
      second.refreshToken,
      new Date(cutoff + 60000)
    );

    expect(await cleanup()).toBe(1);

    expect(
      await readSessions(first.userId)
    ).toHaveLength(0);

    expect(
      await readSessions(second.userId)
    ).toHaveLength(1);
  });

  it("limits deletion to the requested batch size", async () => {
    const account = await register();

    const sessions = [
      await login(account),
      await login(account),
      await login(account)
    ];

    for (const [index, session] of sessions.entries()) {
      await expire(
        account.userId,
        session.refreshToken,
        3 - index
      );
    }

    expect(await cleanup(1)).toBe(1);

    const remaining = await readSessions(account.userId);

    expect(remaining).toHaveLength(2);

    expect(
      remaining.some(
        row => row.token_hash === digest(sessions[0]!.refreshToken)
      )
    ).toBe(false);

    expect(await cleanup(1)).toBe(1);
    expect(await cleanup(1)).toBe(1);
    expect(await cleanup(1)).toBe(0);
  });

  it("preserves another user's active session during cleanup", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const before = await readSessions(second.userId);

    await expire(first.userId, first.refreshToken);

    expect(await cleanup()).toBe(1);

    expect(
      await readSessions(second.userId)
    ).toEqual(before);

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);
  });

  it("supports repeated cleanup without deleting active data", async () => {
    const account = await register();

    const expired = await login(account);
    const active = await login(account);

    await expire(account.userId, expired.refreshToken);

    expect(await cleanup()).toBe(1);

    const before = await readSessions(account.userId);

    expect(await cleanup()).toBe(0);
    expect(await cleanup()).toBe(0);

    expect(
      await readSessions(account.userId)
    ).toEqual(before);

    expect(before).toHaveLength(1);

    expect(before[0]?.token_hash)
      .toBe(digest(active.refreshToken));
  });

  it.each([0, -1, 501, 1.5, NaN, Infinity])(
    "rejects invalid cleanup batch size: %s",
    async batchSize => {
      const account = await issueCredentials();

      await expire(account.userId, account.refreshToken);

      const before = await readSessions(account.userId);

      const result = await cleanup(batchSize).then(
        value => ({ rejected: false as const, value }),
        error => ({ rejected: true as const, error })
      );

      expect(result.rejected).toBe(true);

      if (!result.rejected) {
        throw new Error("Invalid batch size was accepted");
      }

      expect(result.error).toBeInstanceOf(Error);

      expect(result.error).not.toBeInstanceOf(TypeError);

      expect(String(result.error.message))
        .not.toContain("getRepository");

      expect(
        await readSessions(account.userId)
      ).toEqual(before);
    }
  );

  it("accepts the maximum allowed cleanup batch size", async () => {
    const account = await issueCredentials();

    await expire(account.userId, account.refreshToken);

    expect(await cleanup(500)).toBe(1);

    expect(
      await readSessions(account.userId)
    ).toHaveLength(0);
  });

  it("allows fresh login after expired sessions are removed", async () => {
    const account = await issueCredentials();

    await expire(account.userId, account.refreshToken);

    expect(await cleanup()).toBe(1);

    await expectRejected(account.refreshToken);

    const fresh = await login(account);

    expect(
      (await refresh(fresh.refreshToken)).status
    ).toBe(200);

    const rows = await readSessions(account.userId);

    expect(activeRows(rows)).toHaveLength(1);
  });
});
