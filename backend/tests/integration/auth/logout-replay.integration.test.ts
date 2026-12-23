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

describe("Refresh replay after logout", () => {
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

  it("rejects the original refresh token after logout", async () => {
    const account = await issueCredentials();

    await logoutSuccessfully(account);

    await expectRejected(account.refreshToken);

    console.log("PASS: Logged-out credential rejected");
  });

  it("rejects repeated refresh attempts after logout", async () => {
    const account = await issueCredentials();

    await logoutSuccessfully(account);

    for (let index = 0; index < 5; index++) {
      await expectRejected(account.refreshToken);
    }

    console.log("PASS: Repeated logout replay rejected");
  });

  it("rejects the latest rotated token after logout", async () => {
    const original = await issueCredentials();

    const latest = await rotate(original);

    await logoutSuccessfully(latest);

    await expectRejected(latest.refreshToken);

    console.log("PASS: Latest rotated credential rejected");
  });

  it("rejects every previous generation after logout", async () => {
    const first = await issueCredentials();
    const second = await rotate(first);
    const third = await rotate(second);

    await logoutSuccessfully(third);

    for (const account of [
      first,
      second,
      third
    ]) {
      await expectRejected(account.refreshToken);
    }

    console.log("PASS: All token generations rejected");
  });

  it("cannot reactivate a revoked session family", async () => {
    const first = await issueCredentials();
    const second = await rotate(first);

    await logoutSuccessfully(second);

    const before = await readSessions(
      first.userId
    );

    expect(before).toHaveLength(2);

    for (const row of before) {
      expect(row.revoked_at).toBeInstanceOf(Date);
    }

    await expectRejected(first.refreshToken);
    await expectRejected(second.refreshToken);

    const after = await readSessions(
      first.userId
    );

    expect(after).toEqual(before);

    expect(activeRows(after)).toHaveLength(0);

    console.log("PASS: Revoked family cannot reactivate");
  });

  it("does not create replacement rows after logout replay", async () => {
    const account = await issueCredentials();

    await logoutSuccessfully(account);

    const before = await readSessions(
      account.userId
    );

    expect(before).toHaveLength(1);

    await expectRejected(account.refreshToken);

    const after = await readSessions(
      account.userId
    );

    expect(after).toEqual(before);
    expect(after).toHaveLength(1);

    expect(activeRows(after)).toHaveLength(0);

    console.log("PASS: No replacement session created");
  });

  it("preserves another user's valid refresh session", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    await logoutSuccessfully(first);

    const before = await readSessions(
      second.userId
    );

    await expectRejected(first.refreshToken);

    expect(
      await readSessions(second.userId)
    ).toEqual(before);

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Cross-user replay isolation");
  });

  it("preserves independent sessions of the same user", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);

    await logoutSuccessfully(first);

    const before = await readSessions(
      account.userId
    );

    expect(activeRows(before)).toHaveLength(1);

    await expectRejected(first.refreshToken);

    const after = await readSessions(
      account.userId
    );

    expect(after).toEqual(before);

    const active = activeRows(after);

    expect(active).toHaveLength(1);

    expect(active[0]?.token_hash)
      .toBe(digest(second.refreshToken));

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Same-user independent session preserved");
  });

  it("keeps old credentials invalid after a fresh login", async () => {
    const original = await issueCredentials();

    await logoutSuccessfully(original);

    const fresh = await login(original);

    expect(fresh.refreshToken)
      .not.toBe(original.refreshToken);

    const before = await readSessions(
      original.userId
    );

    await expectRejected(original.refreshToken);

    expect(
      await readSessions(original.userId)
    ).toEqual(before);

    const active = activeRows(before);

    expect(active).toHaveLength(1);

    expect(active[0]?.token_hash)
      .toBe(digest(fresh.refreshToken));

    expect(
      (await refresh(fresh.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Old credentials remain invalid after login");
  });

  it("does not disclose credentials during logout replay rejection", async () => {
    const account = await issueCredentials();

    await logoutSuccessfully(account);

    const response = await expectRejected(
      account.refreshToken
    );

    for (const secret of [
      account.refreshToken,
      digest(account.refreshToken),
      account.accessToken,
      account.fixture.password
    ]) {
      expect(
        response.text.includes(secret)
      ).toBe(false);
    }

    console.log("PASS: Logout replay disclosure prevented");
  });
});
