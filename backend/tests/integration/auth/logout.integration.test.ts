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

describe("Logout and refresh cookie removal", () => {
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

  it("accepts a normal authenticated logout", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    expect(response.body.success)
      .not.toBe(false);

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.body)
      .not.toHaveProperty("data.accessToken");

    console.log("PASS: Normal logout");
  });

  it("clears the refresh cookie value", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    const cleared = findResponseCookie(
      response,
      "refreshToken"
    );

    expect(cleared.value).toBe("");

    console.log("PASS: Refresh cookie value cleared");
  });

  it("expires the refresh cookie immediately", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    const cleared = findResponseCookie(
      response,
      "refreshToken"
    );

    const expired =
      (
        typeof cleared.maxAge === "number" &&
        cleared.maxAge <= 0
      ) ||
      (
        cleared.expires !== null &&
        cleared.expires !== undefined &&
        new Date(
          String(cleared.expires)
        ).getTime() <= Date.now()
      );

    expect(expired).toBe(true);

    console.log("PASS: Immediate cookie expiration");
  });

  it("clears the cookie using the original path", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    const cleared = findResponseCookie(
      response,
      "refreshToken"
    );

    expect(account.cookie.path)
      .toBe("/api/auth");

    expect(cleared.path)
      .toBe(account.cookie.path);

    console.log("PASS: Cookie path consistency");
  });

  it("preserves the original cookie domain scope", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    const cleared = findResponseCookie(
      response,
      "refreshToken"
    );

    expect(account.cookie.domain).toBeNull();

    expect(cleared.domain)
      .toBe(account.cookie.domain);

    console.log("PASS: Cookie domain consistency");
  });

  it("preserves cookie security attributes during removal", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    const cleared = findResponseCookie(
      response,
      "refreshToken"
    );

    expect(cleared.httpOnly).toBe(true);

    expect(cleared.secure)
      .toBe(account.cookie.secure);

    expect(
      String(cleared.sameSite).toLowerCase()
    ).toBe("strict");

    console.log("PASS: Cookie removal security attributes");
  });

  it("revokes the logged-out session in the database", async () => {
    const account = await issueCredentials();

    const before = await readSessions(
      account.userId
    );

    expect(before).toHaveLength(1);
    expect(activeRows(before)).toHaveLength(1);

    expect(before[0]?.token_hash)
      .toBe(digest(account.refreshToken));

    const response = await logout(account);

    expect(response.status).toBe(200);

    const after = await readSessions(
      account.userId
    );

    expect(after).toHaveLength(1);

    expect(after[0]?.id)
      .toBe(before[0]?.id);

    expect(after[0]?.revoked_at)
      .not.toBeNull();

    expect(after[0]?.revoked_at)
      .not.toBeUndefined();

    expect(activeRows(after)).toHaveLength(0);

    console.log("PASS: Database session revoked");
  });

  it("preserves another user's session during logout", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const before = await readSessions(
      second.userId
    );

    const response = await logout(first);

    expect(response.status).toBe(200);

    const after = await readSessions(
      second.userId
    );

    expect(after).toEqual(before);

    expect(activeRows(after)).toHaveLength(1);

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Cross-user logout isolation");
  });

  it("preserves an independent session of the same user", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);

    const before = await readSessions(
      account.userId
    );

    expect(before).toHaveLength(2);
    expect(activeRows(before)).toHaveLength(2);

    const response = await logout(first);

    expect(response.status).toBe(200);

    const after = await readSessions(
      account.userId
    );

    expect(after).toHaveLength(2);

    const active = activeRows(after);

    expect(active).toHaveLength(1);

    expect(active[0]?.token_hash)
      .toBe(digest(second.refreshToken));

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Independent session preserved");
  });

  it("prevents logout response credential disclosure and caching", async () => {
    const account = await issueCredentials();

    const response = await logout(account);

    expect(response.status).toBe(200);

    expect(
      String(response.headers["cache-control"])
    ).toContain("no-store");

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

    console.log("PASS: Logout response security");
  });
});
