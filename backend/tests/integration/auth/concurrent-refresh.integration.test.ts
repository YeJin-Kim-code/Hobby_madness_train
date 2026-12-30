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

describe("Concurrent refresh and session integrity", () => {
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

    return {
      ...account,
      accessToken: extractAccessToken(response),
      refreshToken: findResponseCookie(
        response,
        "refreshToken"
      ).value
    };
  }

  async function issueCredentials() {
    return login(await register());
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

  async function parallelRefresh(
    token: string,
    count: number
  ) {
    return Promise.all(
      Array.from(
        { length: count },
        () => refresh(token)
      )
    );
  }

  function activeRows(rows: SessionRow[]) {
    for (const row of rows) {
      expect(row).toHaveProperty("revoked_at");
      expect(row).toHaveProperty("used_at");
    }

    return rows.filter(
      row =>
        row.revoked_at === null &&
        row.used_at === null
    );
  }

  function verifyUniqueHashes(rows: SessionRow[]) {
    expect(
      new Set(
        rows.map(row => row.token_hash)
      ).size
    ).toBe(rows.length);
  }

  async function assertProtectedAccess(
    accessToken: string
  ) {
    const response =
      await runtime.createClient().get(
        "/api/mypage",
        { accessToken }
      );

    expect(response.status).toBe(200);
  }

  it.each([2, 5, 10])(
    "allows only one rotation among %i concurrent requests",
    async (count) => {
      const initial = await issueCredentials();

      const responses = await parallelRefresh(
        initial.refreshToken,
        count
      );

      const successful = responses.filter(
        response => response.status === 200
      );

      const rejected = responses.filter(
        response => response.status === 401
      );

      console.log(
        "Concurrent requests: " + count
      );

      console.log(
        "HTTP statuses: " +
        responses.map(r => r.status).join(", ")
      );

      expect(successful).toHaveLength(1);
      expect(rejected).toHaveLength(count - 1);

      for (const response of rejected) {
        expect(response.body.success).toBe(false);
        expect(response.body).not.toHaveProperty("data");
      }

      const winner = successful[0];

      if (!winner) {
        throw new Error("Missing successful rotation");
      }

      const replacement = findResponseCookie(
        winner,
        "refreshToken"
      ).value;

      expect(replacement)
        .not.toBe(initial.refreshToken);

      const rows = await readSessions(
        initial.userId
      );

      expect(rows).toHaveLength(2);

      verifyUniqueHashes(rows);

      expect(
        rows.some(
          row => row.token_hash ===
            digest(initial.refreshToken)
        )
      ).toBe(true);

      expect(
        rows.some(
          row => row.token_hash ===
            digest(replacement)
        )
      ).toBe(true);

      expect(activeRows(rows)).toHaveLength(0);

      expect(
        (await refresh(replacement)).status
      ).toBe(401);

      expect(
        await readSessions(initial.userId)
      ).toHaveLength(2);

      console.log("PASS: Single rotation");
      console.log("PASS: No duplicate descendants");
      console.log("PASS: Entire replayed family revoked");
    }
  );

  it("preserves integrity when an intermediate token is refreshed concurrently", async () => {
    const initial = await issueCredentials();

    const first = await refresh(
      initial.refreshToken
    );

    expect(first.status).toBe(200);

    const intermediate = findResponseCookie(
      first,
      "refreshToken"
    ).value;

    const responses = await parallelRefresh(
      intermediate,
      5
    );

    expect(
      responses.filter(r => r.status === 200)
    ).toHaveLength(1);

    expect(
      responses.filter(r => r.status === 401)
    ).toHaveLength(4);

    const rows = await readSessions(
      initial.userId
    );

    expect(rows).toHaveLength(3);

    verifyUniqueHashes(rows);

    expect(activeRows(rows)).toHaveLength(0);

    console.log("PASS: Multi-generation concurrency");
  });

  it("allows different users to refresh concurrently", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const responses = await Promise.all([
      refresh(first.refreshToken),
      refresh(second.refreshToken)
    ]);

    expect(
      responses.map(r => r.status)
    ).toEqual([200, 200]);

    for (const account of [first, second]) {
      const rows = await readSessions(
        account.userId
      );

      expect(rows).toHaveLength(2);
      expect(activeRows(rows)).toHaveLength(1);

      verifyUniqueHashes(rows);
    }

    for (const response of responses) {
      await assertProtectedAccess(
        extractAccessToken(response)
      );
    }

    console.log("PASS: Cross-user concurrent refresh");
  });

  it("allows independent sessions of the same user to refresh concurrently", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);

    const responses = await Promise.all([
      refresh(first.refreshToken),
      refresh(second.refreshToken)
    ]);

    expect(
      responses.map(r => r.status)
    ).toEqual([200, 200]);

    const rows = await readSessions(
      account.userId
    );

    expect(rows).toHaveLength(4);
    expect(activeRows(rows)).toHaveLength(2);

    verifyUniqueHashes(rows);

    for (const response of responses) {
      const replacement = findResponseCookie(
        response,
        "refreshToken"
      ).value;

      expect(
        activeRows(rows).some(
          row => row.token_hash === digest(replacement)
        )
      ).toBe(true);
    }

    console.log("PASS: Independent same-user sessions");
  });

  it("isolates concurrent replay from another user's valid refresh", async () => {
    const attacked = await issueCredentials();
    const independent = await issueCredentials();

    const [attackResponses, valid] =
      await Promise.all([
        parallelRefresh(attacked.refreshToken, 5),
        refresh(independent.refreshToken)
      ]);

    expect(
      attackResponses.filter(r => r.status === 200)
    ).toHaveLength(1);

    expect(
      attackResponses.filter(r => r.status === 401)
    ).toHaveLength(4);

    expect(valid.status).toBe(200);

    const attackedRows = await readSessions(
      attacked.userId
    );

    const independentRows = await readSessions(
      independent.userId
    );

    expect(attackedRows).toHaveLength(2);
    expect(activeRows(attackedRows)).toHaveLength(0);

    expect(independentRows).toHaveLength(2);
    expect(activeRows(independentRows)).toHaveLength(1);

    await assertProtectedAccess(
      extractAccessToken(valid)
    );

    console.log("PASS: Concurrent cross-user isolation");
  });

  it("isolates replay from a separate session of the same user", async () => {
    const account = await register();

    const attacked = await login(account);
    const independent = await login(account);

    const [attackResponses, valid] =
      await Promise.all([
        parallelRefresh(attacked.refreshToken, 5),
        refresh(independent.refreshToken)
      ]);

    expect(
      attackResponses.filter(r => r.status === 200)
    ).toHaveLength(1);

    expect(
      attackResponses.filter(r => r.status === 401)
    ).toHaveLength(4);

    expect(valid.status).toBe(200);

    const rows = await readSessions(
      account.userId
    );

    expect(rows).toHaveLength(4);

    const active = activeRows(rows);

    expect(active).toHaveLength(1);

    const replacement = findResponseCookie(
      valid,
      "refreshToken"
    ).value;

    expect(active[0]?.token_hash)
      .toBe(digest(replacement));

    verifyUniqueHashes(rows);

    expect(
      (await refresh(replacement)).status
    ).toBe(200);

    console.log("PASS: Concurrent same-user session isolation");
  });

  it("allows fresh login after concurrent replay revocation", async () => {
    const initial = await issueCredentials();

    const responses = await parallelRefresh(
      initial.refreshToken,
      5
    );

    expect(
      responses.filter(r => r.status === 200)
    ).toHaveLength(1);

    expect(
      responses.filter(r => r.status === 401)
    ).toHaveLength(4);

    const revoked = await readSessions(
      initial.userId
    );

    expect(revoked).toHaveLength(2);
    expect(activeRows(revoked)).toHaveLength(0);

    const fresh = await login(initial);

    expect(fresh.refreshToken)
      .not.toBe(initial.refreshToken);

    const refreshed = await refresh(
      fresh.refreshToken
    );

    expect(refreshed.status).toBe(200);

    await assertProtectedAccess(
      extractAccessToken(refreshed)
    );

    const rows = await readSessions(
      initial.userId
    );

    expect(rows).toHaveLength(4);
    expect(activeRows(rows)).toHaveLength(1);

    verifyUniqueHashes(rows);

    for (const old of revoked) {
      const current = rows.find(
        row => String(row.id) === String(old.id)
      );

      expect(current).toBeDefined();
      expect(current?.revoked_at).not.toBeNull();
    }

    console.log("PASS: Recovery after concurrent replay");
  });

  it("rejects repeated concurrent requests against a revoked family", async () => {
    const initial = await issueCredentials();

    const first = await parallelRefresh(
      initial.refreshToken,
      5
    );

    const successful = first.filter(
      response => response.status === 200
    );

    expect(successful).toHaveLength(1);

    const winner = successful[0];

    if (!winner) {
      throw new Error("Missing successful rotation");
    }

    const replacement = findResponseCookie(
      winner,
      "refreshToken"
    ).value;

    const second = await Promise.all([
      ...Array.from(
        { length: 5 },
        () => refresh(initial.refreshToken)
      ),
      ...Array.from(
        { length: 5 },
        () => refresh(replacement)
      )
    ]);

    expect(second).toHaveLength(10);

    expect(
      second.every(r => r.status === 401)
    ).toBe(true);

    const rows = await readSessions(
      initial.userId
    );

    expect(rows).toHaveLength(2);
    expect(activeRows(rows)).toHaveLength(0);

    verifyUniqueHashes(rows);

    console.log("PASS: Revoked family cannot reactivate");
  });
});
