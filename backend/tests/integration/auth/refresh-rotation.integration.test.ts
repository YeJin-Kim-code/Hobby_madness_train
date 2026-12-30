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

describe("Refresh token rotation", () => {
  const runtime = useRealTestApplication();

  type SessionRow = Record<string, unknown>;

  function digest(token: string): string {
    return createHash("sha256")
      .update(token)
      .digest("hex");
  }

  function timestamp(value: unknown): number {
    if (!(value instanceof Date)) {
      throw new Error("Expected hydrated database Date");
    }

    const result = value.getTime();

    expect(Number.isFinite(result)).toBe(true);

    return result;
  }

  function isActive(row: SessionRow): boolean {
    return (
      row.used_at === null &&
      row.revoked_at === null &&
      timestamp(row.expires_at) > Date.now()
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

  async function rotate(cookie: ParsedCookie) {
    const response = await runtime.createClient().post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: toCookieRequestHeader(cookie)
        }
      }
    );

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

  async function expectProtectedAccess(
    accessToken: string
  ) {
    const response = await runtime.createClient().get(
      "/api/mypage",
      { accessToken }
    );

    expect(response.status).toBe(200);
  }

  it("issues a different refresh token on successful rotation", async () => {
    const initial = await issueCredentials();

    const rotated = await rotate(initial.cookie);

    expect(
      initial.cookie.value === rotated.cookie.value
    ).toBe(false);

    console.log("PASS: New refresh credential issued");
  });

  it("marks the previous token as consumed in the database", async () => {
    const initial = await issueCredentials();

    const before = await findSession(
      initial.userId,
      initial.cookie
    );

    expect(isActive(before)).toBe(true);

    const start = Date.now();

    await rotate(initial.cookie);

    const end = Date.now();

    const after = await findSession(
      initial.userId,
      initial.cookie
    );

    expect(after.id).toBe(before.id);
    expect(after.session_id).toBe(before.session_id);
    expect(after.revoked_at).toBeNull();

    expect(timestamp(after.used_at))
      .toBeGreaterThanOrEqual(start);

    expect(timestamp(after.used_at))
      .toBeLessThanOrEqual(end);

    expect(isActive(after)).toBe(false);

    console.log("PASS: Previous token consumed");
  });

  it("persists a new active token in the same session", async () => {
    const initial = await issueCredentials();

    const rotated = await rotate(initial.cookie);

    const oldRow = await findSession(
      initial.userId,
      initial.cookie
    );

    const newRow = await findSession(
      initial.userId,
      rotated.cookie
    );

    expect(newRow.id).not.toBe(oldRow.id);

    expect(newRow.session_id)
      .toBe(oldRow.session_id);

    expect(Number(newRow.user_id))
      .toBe(initial.userId);

    expect(oldRow.used_at).toBeInstanceOf(Date);
    expect(oldRow.revoked_at).toBeNull();

    expect(newRow.used_at).toBeNull();
    expect(newRow.revoked_at).toBeNull();

    expect(isActive(oldRow)).toBe(false);
    expect(isActive(newRow)).toBe(true);

    console.log("PASS: New active token persisted");
  });

  it("retains token history with exactly one active replacement", async () => {
    const initial = await issueCredentials();

    const before = await readSessions(
      initial.userId
    );

    expect(before).toHaveLength(1);

    await rotate(initial.cookie);

    const after = await readSessions(
      initial.userId
    );

    expect(after).toHaveLength(2);

    expect(after.filter(isActive))
      .toHaveLength(1);

    expect(
      after.filter(
        row =>
          row.used_at instanceof Date &&
          row.revoked_at === null
      )
    ).toHaveLength(1);

    expect(
      new Set(after.map(row => row.session_id)).size
    ).toBe(1);

    console.log("PASS: Rotation history integrity");
  });

  it("stores the replacement hash without storing raw credentials", async () => {
    const initial = await issueCredentials();

    const rotated = await rotate(initial.cookie);

    const newRow = await findSession(
      initial.userId,
      rotated.cookie
    );

    expect(
      newRow.token_hash === digest(rotated.cookie.value)
    ).toBe(true);

    expect(
      newRow.token_hash === digest(initial.cookie.value)
    ).toBe(false);

    const rows = await readSessions(
      initial.userId
    );

    const serialized = JSON.stringify(rows);

    expect(
      serialized.includes(initial.cookie.value)
    ).toBe(false);

    expect(
      serialized.includes(rotated.cookie.value)
    ).toBe(false);

    console.log("PASS: Rotated credential hash storage");
  });

  it("maintains refresh cookie security attributes", async () => {
    const initial = await issueCredentials();

    const rotated = await rotate(initial.cookie);

    expect(rotated.cookie.name).toBe("refreshToken");
    expect(rotated.cookie.httpOnly).toBe(true);
    expect(rotated.cookie.sameSite).toBe("strict");
    expect(rotated.cookie.path).toBe("/api/auth");
    expect(rotated.cookie.secure).toBe(false);
    expect(rotated.cookie.domain).toBeNull();

    console.log("PASS: Rotated cookie security");
  });

  it("preserves absolute session expiration and cookie consistency", async () => {
    const initial = await issueCredentials();

    const original = await findSession(
      initial.userId,
      initial.cookie
    );

    const originalCreated = timestamp(
      original.created_at
    );

    const originalExpiry = timestamp(
      original.expires_at
    );

    expect(originalExpiry - originalCreated)
      .toBe(604800000);

    await new Promise<void>(
      resolve => setTimeout(resolve, 1100)
    );

    const rotated = await rotate(initial.cookie);

    const replacement = await findSession(
      initial.userId,
      rotated.cookie
    );

    const replacementCreated = timestamp(
      replacement.created_at
    );

    const replacementExpiry = timestamp(
      replacement.expires_at
    );

    expect(replacementCreated)
      .toBeGreaterThanOrEqual(
        originalCreated + 1000
      );

    expect(replacementExpiry)
      .toBe(originalExpiry);

    expect(replacement.session_id)
      .toBe(original.session_id);

    const remainingMs =
      replacementExpiry - Date.now();

    expect(remainingMs)
      .toBeGreaterThanOrEqual(604780000);

    expect(remainingMs)
      .toBeLessThan(604800000);

    const cookieExpiry = new Date(
      String(rotated.cookie.expires)
    ).getTime();

    expect(Number.isFinite(cookieExpiry))
      .toBe(true);

    expect(
      Math.abs(cookieExpiry - replacementExpiry)
    ).toBeLessThanOrEqual(2000);

    const maxAge = rotated.cookie.maxAge;

    expect(typeof maxAge).toBe("number");

    if (typeof maxAge !== "number") {
      throw new Error("Missing cookie Max-Age");
    }

    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThan(604800);

    expect(
      Math.abs(maxAge * 1000 - remainingMs)
    ).toBeLessThanOrEqual(2000);

    console.log("Original session TTL: 604800 seconds");

    console.log(
      "Remaining session seconds: " +
      Math.floor(remainingMs / 1000)
    );

    console.log("PASS: Absolute session expiration preserved");
    console.log("PASS: Database and cookie expiration consistency");
  });

  it("supports consecutive rotation with the latest credential", async () => {
    const initial = await issueCredentials();

    const second = await rotate(initial.cookie);

    const third = await rotate(second.cookie);

    expect(
      new Set([
        initial.cookie.value,
        second.cookie.value,
        third.cookie.value
      ]).size
    ).toBe(3);

    const rows = await readSessions(
      initial.userId
    );

    expect(rows).toHaveLength(3);

    expect(rows.filter(isActive))
      .toHaveLength(1);

    expect(
      rows.filter(
        row => row.used_at instanceof Date
      )
    ).toHaveLength(2);

    expect(
      rows.every(
        row => row.revoked_at === null
      )
    ).toBe(true);

    expect(
      new Set(rows.map(row => row.session_id)).size
    ).toBe(1);

    expect(
      new Set(
        rows.map(row => timestamp(row.expires_at))
      ).size
    ).toBe(1);

    const latest = await findSession(
      initial.userId,
      third.cookie
    );

    expect(isActive(latest)).toBe(true);

    await expectProtectedAccess(
      third.accessToken
    );

    console.log("PASS: Consecutive rotation chain");
  });

  it("keeps another user's session unchanged", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const before = await readSessions(
      second.userId
    );

    expect(before).toHaveLength(1);

    await rotate(first.cookie);

    const after = await readSessions(
      second.userId
    );

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    expect(after.filter(isActive))
      .toHaveLength(1);

    await expectProtectedAccess(
      second.accessToken
    );

    console.log("PASS: Cross-user rotation isolation");
  });

  it("preserves independent login sessions of the same user", async () => {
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

    const before = await findSession(
      initial.userId,
      independent
    );

    expect(isActive(before)).toBe(true);

    await rotate(initial.cookie);

    const after = await findSession(
      initial.userId,
      independent
    );

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    const rows = await readSessions(
      initial.userId
    );

    expect(rows).toHaveLength(3);

    expect(rows.filter(isActive))
      .toHaveLength(2);

    expect(
      new Set(rows.map(row => row.session_id)).size
    ).toBe(2);

    expect(
      rows.filter(
        row => row.used_at instanceof Date
      )
    ).toHaveLength(1);

    console.log("PASS: Independent login session preserved");
  });

  it("keeps refresh credentials and hashes out of the response body", async () => {
    const initial = await issueCredentials();

    const rotated = await rotate(initial.cookie);

    for (const secret of [
      initial.cookie.value,
      rotated.cookie.value,
      digest(initial.cookie.value),
      digest(rotated.cookie.value)
    ]) {
      expect(
        rotated.response.text.includes(secret)
      ).toBe(false);
    }

    console.log("PASS: Credential disclosure prevented");
  });

  it("preserves protected API access after rotation", async () => {
    const initial = await issueCredentials();

    const rotated = await rotate(initial.cookie);

    await expectProtectedAccess(
      rotated.accessToken
    );

    console.log("PASS: Rotated access token authentication");
  });
});
