import {
  describe,
  expect,
  it
} from "vitest";

import { createHash } from "node:crypto";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken,
  findResponseCookie,
  toCookieRequestHeader
} from "../../helpers/auth-cookie.helper";

import type {
  ParsedCookie
} from "../../helpers/auth-cookie.helper";

describe("Refresh token replay protection", () => {
  const runtime = useRealTestApplication();

  type SessionRow = Record<string, unknown>;

  function digest(token: string): string {
    return createHash("sha256")
      .update(token)
      .digest("hex");
  }

  function isActive(row: SessionRow): boolean {
    return (
      row.used_at === null &&
      row.revoked_at === null &&
      row.expires_at instanceof Date &&
      row.expires_at.getTime() > Date.now()
    );
  }

  async function readSessions(
    userId: number
  ): Promise<SessionRow[]> {
    return runtime.getDataSource().query(
      "SELECT * FROM refresh_tokens WHERE user_id = ? ORDER BY id",
      [userId]
    );
  }

  async function findSession(
    userId: number,
    cookie: ParsedCookie
  ): Promise<SessionRow> {
    const rows = await readSessions(userId);

    const matches = rows.filter(
      row => row.token_hash === digest(cookie.value)
    );

    expect(matches).toHaveLength(1);

    const row = matches[0];

    if (!row) {
      throw new Error("Expected session not found");
    }

    return row;
  }

  async function readFamily(
    userId: number,
    cookie: ParsedCookie
  ): Promise<SessionRow[]> {
    const target = await findSession(
      userId,
      cookie
    );

    expect(typeof target.session_id).toBe("string");

    const rows = await readSessions(userId);

    return rows.filter(
      row => row.session_id === target.session_id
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
      cookie: findResponseCookie(
        login,
        "refreshToken"
      )
    };
  }

  async function requestRefresh(
    cookie: ParsedCookie
  ) {
    return runtime.createClient().post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: toCookieRequestHeader(cookie)
        }
      }
    );
  }

  async function rotate(cookie: ParsedCookie) {
    const response = await requestRefresh(cookie);

    expect(response.status).toBe(200);

    return {
      response,
      accessToken: extractAccessToken(response),
      cookie: findResponseCookie(
        response,
        "refreshToken"
      )
    };
  }

  async function rejectReplay(
    cookie: ParsedCookie
  ) {
    const response = await requestRefresh(cookie);

    expect(response.status).toBe(401);

    expect(response.body.success).toBe(false);

    expect(response.body)
      .not.toHaveProperty("data");

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.body)
      .not.toHaveProperty("refreshToken");

    expect(
      response.text.includes(cookie.value)
    ).toBe(false);

    const headers = response.headers["set-cookie"];

    if (headers) {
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
    }

    return response;
  }

  async function expectRevokedFamily(
    userId: number,
    cookie: ParsedCookie,
    expectedCount: number
  ) {
    const rows = await readFamily(
      userId,
      cookie
    );

    expect(rows).toHaveLength(expectedCount);

    expect(rows.filter(isActive))
      .toHaveLength(0);

    expect(
      rows.every(
        row =>
          row.revoked_at instanceof Date &&
          Number.isFinite(
            row.revoked_at.getTime()
          )
      )
    ).toBe(true);

    return rows;
  }

  it("rejects a previously consumed refresh token", async () => {
    const initial = await issueCredentials();

    await rotate(initial.cookie);

    const consumed = await findSession(
      initial.userId,
      initial.cookie
    );

    expect(consumed.used_at)
      .toBeInstanceOf(Date);

    expect(consumed.revoked_at)
      .toBeNull();

    await rejectReplay(initial.cookie);

    console.log("PASS: Consumed token replay rejected");
  });

  it("revokes the complete affected session family", async () => {
    const initial = await issueCredentials();

    const replacement = await rotate(
      initial.cookie
    );

    const active = await findSession(
      initial.userId,
      replacement.cookie
    );

    expect(isActive(active)).toBe(true);

    await rejectReplay(initial.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      2
    );

    console.log("PASS: Entire affected family revoked");
  });

  it("rejects the replacement token after replay detection", async () => {
    const initial = await issueCredentials();

    const replacement = await rotate(
      initial.cookie
    );

    await rejectReplay(initial.cookie);

    await rejectReplay(replacement.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      2
    );

    console.log("PASS: Replacement token cannot refresh");
  });

  it("revokes all descendants of an older consumed token", async () => {
    const initial = await issueCredentials();

    const second = await rotate(initial.cookie);
    const third = await rotate(second.cookie);
    const fourth = await rotate(third.cookie);

    await rejectReplay(initial.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      4
    );

    await rejectReplay(second.cookie);
    await rejectReplay(third.cookie);
    await rejectReplay(fourth.cookie);

    console.log("PASS: Multi-generation replay protection");
  });

  it("detects replay of an intermediate token", async () => {
    const initial = await issueCredentials();

    const second = await rotate(initial.cookie);
    const third = await rotate(second.cookie);

    await rejectReplay(second.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      3
    );

    await rejectReplay(third.cookie);

    console.log("PASS: Intermediate token replay rejected");
  });

  it("does not create new session rows during replay rejection", async () => {
    const initial = await issueCredentials();

    await rotate(initial.cookie);

    const before = await readSessions(
      initial.userId
    );

    await rejectReplay(initial.cookie);

    const after = await readSessions(
      initial.userId
    );

    expect(after).toHaveLength(before.length);

    expect(
      after.map(row => row.id)
    ).toEqual(
      before.map(row => row.id)
    );

    expect(
      JSON.stringify(
        after.map(row => row.token_hash)
      ) ===
      JSON.stringify(
        before.map(row => row.token_hash)
      )
    ).toBe(true);

    console.log("PASS: No session created by replay");
  });

  it("keeps repeated replay attempts rejected", async () => {
    const initial = await issueCredentials();

    const replacement = await rotate(
      initial.cookie
    );

    await rejectReplay(initial.cookie);

    for (let attempt = 0; attempt < 3; attempt++) {
      await rejectReplay(initial.cookie);
    }

    await rejectReplay(replacement.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      2
    );

    console.log("PASS: Repeated replay remains blocked");
  });

  it("preserves another user's independent session", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    await rotate(first.cookie);

    const before = await readSessions(
      second.userId
    );

    await rejectReplay(first.cookie);

    const after = await readSessions(
      second.userId
    );

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    expect(after.filter(isActive))
      .toHaveLength(1);

    const legitimate = await rotate(
      second.cookie
    );

    const protectedResponse =
      await runtime.createClient().get(
        "/api/mypage",
        { accessToken: legitimate.accessToken }
      );

    expect(protectedResponse.status).toBe(200);

    console.log("PASS: Other user session preserved");
  });

  it("preserves a separate login session of the same user", async () => {
    const initial = await issueCredentials();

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

    const independent = findResponseCookie(
      login,
      "refreshToken"
    );

    const before = await readFamily(
      initial.userId,
      independent
    );

    await rotate(initial.cookie);

    await rejectReplay(initial.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      2
    );

    const after = await readFamily(
      initial.userId,
      independent
    );

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    expect(after.filter(isActive))
      .toHaveLength(1);

    await rotate(independent);

    console.log("PASS: Separate login session preserved");
  });

  it("allows a new login after the affected family is revoked", async () => {
    const initial = await issueCredentials();

    await rotate(initial.cookie);

    await rejectReplay(initial.cookie);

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
    );

    const oldRow = await findSession(
      initial.userId,
      initial.cookie
    );

    const newRow = await findSession(
      initial.userId,
      fresh
    );

    expect(newRow.session_id)
      .not.toBe(oldRow.session_id);

    expect(isActive(newRow)).toBe(true);

    await rotate(fresh);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      2
    );

    console.log("PASS: Fresh login recovery");
  });

  it("does not disclose credentials or hashes during replay rejection", async () => {
    const initial = await issueCredentials();

    const replacement = await rotate(
      initial.cookie
    );

    const response = await rejectReplay(
      initial.cookie
    );

    for (const secret of [
      initial.cookie.value,
      replacement.cookie.value,
      digest(initial.cookie.value),
      digest(replacement.cookie.value),
      initial.accessToken,
      replacement.accessToken
    ]) {
      expect(
        response.text.includes(secret)
      ).toBe(false);
    }

    expect(
      String(response.headers["cache-control"])
    ).toContain("no-store");

    console.log("PASS: Replay response disclosure prevented");
  });

  it("keeps the affected family revoked after subsequent valid login", async () => {
    const initial = await issueCredentials();

    const replacement = await rotate(
      initial.cookie
    );

    await rejectReplay(initial.cookie);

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
    );

    await rejectReplay(initial.cookie);
    await rejectReplay(replacement.cookie);

    await expectRevokedFamily(
      initial.userId,
      initial.cookie,
      2
    );

    const current = await findSession(
      initial.userId,
      fresh
    );

    expect(isActive(current)).toBe(true);

    await rotate(fresh);

    console.log("PASS: Revoked family cannot reactivate");
  });
});
