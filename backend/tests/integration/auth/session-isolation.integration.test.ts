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

describe("User session and authorization isolation", () => {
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

  async function expectIdentity(
    token: string,
    expectedEmail: string,
    excludedEmail?: string,
    refreshToken?: string
  ) {
    const response = await runtime.createClient().get(
      "/api/mypage",
      {
        accessToken: token,
        ...(refreshToken
          ? {
              headers: {
                Cookie: "refreshToken=" + refreshToken
              }
            }
          : {})
      }
    );

    expect(response.status).toBe(200);

    expect(response.text)
      .toContain(expectedEmail);

    if (excludedEmail) {
      expect(response.text)
        .not.toContain(excludedEmail);
    }

    return response;
  }

  it("authenticates each user with their own access token", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    expect(first.userId).not.toBe(second.userId);

    await expectIdentity(
      first.accessToken,
      first.fixture.email,
      second.fixture.email
    );

    await expectIdentity(
      second.accessToken,
      second.fixture.email,
      first.fixture.email
    );

    console.log("PASS: Independent access identities");
  });

  it("keeps refreshed access tokens bound to their original owners", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const refreshedFirst = await rotate(first);
    const refreshedSecond = await rotate(second);

    await expectIdentity(
      refreshedFirst.accessToken,
      first.fixture.email,
      second.fixture.email
    );

    await expectIdentity(
      refreshedSecond.accessToken,
      second.fixture.email,
      first.fixture.email
    );

    console.log("PASS: Independent refreshed identities");
  });

  it("uses bearer identity instead of an unrelated refresh cookie", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const firstBefore = await readSessions(first.userId);
    const secondBefore = await readSessions(second.userId);

    await expectIdentity(
      first.accessToken,
      first.fixture.email,
      second.fixture.email,
      second.refreshToken
    );

    await expectIdentity(
      second.accessToken,
      second.fixture.email,
      first.fixture.email,
      first.refreshToken
    );

    expect(
      await readSessions(first.userId)
    ).toEqual(firstBefore);

    expect(
      await readSessions(second.userId)
    ).toEqual(secondBefore);

    console.log("PASS: Bearer identity isolation");
  });

  it("uses refresh cookie identity instead of an unrelated bearer token", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const firstBefore = await readSessions(first.userId);

    const response = await runtime.createClient().post(
      "/api/auth/refresh",
      {
        accessToken: first.accessToken,
        headers: {
          Cookie: "refreshToken=" + second.refreshToken
        }
      }
    );

    expect(response.status).toBe(200);

    await expectIdentity(
      extractAccessToken(response),
      second.fixture.email,
      first.fixture.email
    );

    expect(
      await readSessions(first.userId)
    ).toEqual(firstBefore);

    const secondRows = await readSessions(second.userId);

    expect(secondRows).toHaveLength(2);
    expect(activeRows(secondRows)).toHaveLength(1);

    console.log("PASS: Refresh cookie identity isolation");
  });

  it("persists distinct session identifiers and correct owners", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const firstRows = await readSessions(first.userId);
    const secondRows = await readSessions(second.userId);

    expect(firstRows).toHaveLength(1);
    expect(secondRows).toHaveLength(1);

    const a = firstRows[0]!;
    const b = secondRows[0]!;

    expect(Number(a.user_id)).toBe(first.userId);
    expect(Number(b.user_id)).toBe(second.userId);

    expect(a.session_id).not.toBe(b.session_id);
    expect(a.token_hash).not.toBe(b.token_hash);

    expect(a.token_hash).toBe(digest(first.refreshToken));
    expect(b.token_hash).toBe(digest(second.refreshToken));

    console.log("PASS: Session ownership integrity");
  });

  it("isolates identities across concurrent protected requests", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    await Promise.all(
      Array.from({ length: 10 }, (_, index) => {
        const owner = index % 2 === 0
          ? first
          : second;

        const other = index % 2 === 0
          ? second
          : first;

        return expectIdentity(
          owner.accessToken,
          owner.fixture.email,
          other.fixture.email
        );
      })
    );

    console.log("PASS: Concurrent identity isolation");
  });

  it("preserves distinct session families for the same user", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);

    const before = await readSessions(account.userId);

    expect(before).toHaveLength(2);

    expect(
      new Set(before.map(row => row.session_id)).size
    ).toBe(2);

    await rotate(first);
    await rotate(second);

    const after = await readSessions(account.userId);

    expect(after).toHaveLength(4);

    const active = activeRows(after);

    expect(active).toHaveLength(2);

    expect(
      new Set(active.map(row => row.session_id)).size
    ).toBe(2);

    console.log("PASS: Independent same-user session families");
  });

  it("isolates logout from other users and independent sessions", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);
    const other = await issueCredentials();

    const otherBefore = await readSessions(other.userId);

    await logoutSuccessfully(first);
    await expectRejected(first.refreshToken);

    expect(
      await readSessions(other.userId)
    ).toEqual(otherBefore);

    const ownRows = await readSessions(account.userId);

    expect(activeRows(ownRows)).toHaveLength(1);

    expect(activeRows(ownRows)[0]?.token_hash)
      .toBe(digest(second.refreshToken));

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);

    expect(
      (await refresh(other.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Logout session boundary");
  });

  it("limits replay revocation to the affected session family", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);
    const other = await issueCredentials();

    const replacement = await rotate(first);

    const otherBefore = await readSessions(other.userId);

    await expectRejected(first.refreshToken);
    await expectRejected(replacement.refreshToken);

    const rows = await readSessions(account.userId);

    expect(rows).toHaveLength(3);

    const active = activeRows(rows);

    expect(active).toHaveLength(1);

    expect(active[0]?.token_hash)
      .toBe(digest(second.refreshToken));

    expect(
      await readSessions(other.userId)
    ).toEqual(otherBefore);

    expect(
      (await refresh(second.refreshToken)).status
    ).toBe(200);

    expect(
      (await refresh(other.refreshToken)).status
    ).toBe(200);

    console.log("PASS: Replay revocation boundary");
  });

  it("does not expose another user's credentials in protected responses", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const response = await expectIdentity(
      first.accessToken,
      first.fixture.email,
      second.fixture.email
    );

    for (const secret of [
      first.fixture.password,
      second.fixture.password,
      first.refreshToken,
      second.refreshToken,
      digest(first.refreshToken),
      digest(second.refreshToken),
      second.accessToken
    ]) {
      expect(
        response.text.includes(secret)
      ).toBe(false);
    }

    console.log("PASS: Cross-user credential disclosure prevented");
  });
});
