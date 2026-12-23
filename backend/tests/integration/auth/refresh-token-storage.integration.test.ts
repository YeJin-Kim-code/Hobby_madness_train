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
  findResponseCookie,
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

describe("Refresh token hash storage", () => {
  const runtime = useRealTestApplication();

  function sha256(value: string): string {
    return createHash("sha256")
      .update(value, "utf8")
      .digest("hex");
  }

  async function register() {
    const fixture = createUserFixture();

    const client = runtime.createClient();

    const response = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(response.status).toBe(201);

    return {
      fixture,
      userId: Number(response.body.data.id)
    };
  }

  type Account =
    Awaited<ReturnType<typeof register>>;

  async function login(
    account: Account
  ) {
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

    const cookie = findResponseCookie(
      response,
      "refreshToken"
    );

    return {
      client,
      response,
      token: cookie.value,
      accessToken: extractAccessToken(response),
      userId: account.userId
    };
  }

  async function issueSession() {
    return login(await register());
  }

  async function readSessions() {
    const rows: Record<string, unknown>[] =
      await runtime.getDataSource().query(
        "SELECT * FROM refresh_tokens ORDER BY id"
      );

    return rows;
  }

  function hashColumn(): string {
    const source = runtime.getDataSource();

    const metadata = source.entityMetadatas.find(
      item => item.tableName === "refresh_tokens"
    );

    if (!metadata) {
      throw new Error("Refresh token entity metadata missing");
    }

    const candidates = metadata.columns.filter(
      column =>
        /^(token_?hash|refresh_?token_?hash|hashed_?token)$/i
          .test(column.databaseName) ||
        /^(tokenHash|refreshTokenHash|hashedToken)$/i
          .test(column.propertyName)
    );

    if (candidates.length !== 1) {
      throw new Error(
        "Refresh hash column requires source contract review"
      );
    }

    const column = candidates[0];

    if (!column) {
      throw new Error("Refresh hash column missing");
    }

    return column.databaseName;
  }

  function readHash(
    row: Record<string, unknown>
  ): string {
    const value = row[hashColumn()];

    if (typeof value !== "string") {
      throw new Error("Stored refresh hash missing");
    }

    return value;
  }

  async function singleSession() {
    const rows = await readSessions();

    expect(rows).toHaveLength(1);

    const row = rows[0];

    if (!row) {
      throw new Error("Session row missing");
    }

    return row;
  }

  it("persists exactly one session for the correct user", async () => {
    const session = await issueSession();

    const row = await singleSession();

    expect(Number(row.user_id))
      .toBe(session.userId);

    expect(row.revoked_at)
      .toBeNull();

    console.log("PASS: Correct session ownership");
  });

  it("never stores the raw refresh token in its session row", async () => {
    const session = await issueSession();

    const row = await singleSession();

    expect(session.token.length)
      .toBeGreaterThan(0);

    const serialized = JSON.stringify(row);

    expect(
      serialized.includes(session.token)
    ).toBe(false);

    console.log("PASS: Raw refresh token storage prevented");
  });

  it("stores a valid SHA-256 hexadecimal digest", async () => {
    await issueSession();

    const hash = readHash(
      await singleSession()
    );

    expect(hash.length)
      .toBe(64);

    expect(
      /^[a-f0-9]{64}$/.test(hash)
    ).toBe(true);

    console.log("PASS: SHA-256 digest format");
  });

  it("stores the SHA-256 digest of the issued cookie token", async () => {
    const session = await issueSession();

    const stored = readHash(
      await singleSession()
    );

    const expected = sha256(session.token);

    expect(stored === expected)
      .toBe(true);

    console.log("PASS: Cookie token and stored digest match");
  });

  it("does not store the access token as the refresh hash", async () => {
    const session = await issueSession();

    const row = await singleSession();

    const hash = readHash(row);

    expect(
      JSON.stringify(row).includes(
        session.accessToken
      )
    ).toBe(false);

    expect(
      hash === sha256(session.accessToken)
    ).toBe(false);

    console.log("PASS: Access and refresh credentials separated");
  });

  it("stores distinct hashes for independent login sessions", async () => {
    const account = await register();

    const first = await login(account);
    const second = await login(account);

    const rows = await readSessions();

    expect(rows).toHaveLength(2);

    const hashes = rows.map(readHash);

    expect(
      first.token === second.token
    ).toBe(false);

    expect(new Set(hashes).size)
      .toBe(2);

    expect(
      hashes.includes(sha256(first.token))
    ).toBe(true);

    expect(
      hashes.includes(sha256(second.token))
    ).toBe(true);

    expect(
      rows.every(
        row => Number(row.user_id) === account.userId
      )
    ).toBe(true);

    console.log("PASS: Independent session hashes");
  });

  it("keeps refresh hashes isolated between users", async () => {
    const first = await issueSession();
    const second = await issueSession();

    const rows = await readSessions();

    expect(rows).toHaveLength(2);

    const firstRow = rows.find(
      row => Number(row.user_id) === first.userId
    );

    const secondRow = rows.find(
      row => Number(row.user_id) === second.userId
    );

    if (!firstRow || !secondRow) {
      throw new Error("User session missing");
    }

    expect(
      readHash(firstRow) === sha256(first.token)
    ).toBe(true);

    expect(
      readHash(secondRow) === sha256(second.token)
    ).toBe(true);

    expect(
      readHash(firstRow) === readHash(secondRow)
    ).toBe(false);

    console.log("PASS: User refresh hash isolation");
  });

  it("does not expose the stored hash in the login response", async () => {
    const session = await issueSession();

    const hash = readHash(
      await singleSession()
    );

    expect(
      session.response.text.includes(hash)
    ).toBe(false);

    expect(
      session.response.text.includes(session.token)
    ).toBe(false);

    console.log("PASS: Refresh credential disclosure prevented");
  });

  it("rejects the stored hash as a refresh credential", async () => {
    await issueSession();

    const row = await singleSession();

    const hash = readHash(row);

    const attacker = runtime.createClient();

    const response = await attacker.post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: "refreshToken=" + hash
        }
      }
    );

    expect(response.status)
      .toBe(401);

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.body)
      .not.toHaveProperty("data.accessToken");

    const after = await singleSession();

    expect(
      readHash(after) === hash
    ).toBe(true);

    expect(after.revoked_at)
      .toBeNull();

    console.log("PASS: Stored hash cannot authenticate");
  });

  it("preserves the original session after hash replay rejection", async () => {
    const session = await issueSession();

    const hash = readHash(
      await singleSession()
    );

    const attacker = runtime.createClient();

    const rejected = await attacker.post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: "refreshToken=" + hash
        }
      }
    );

    expect(rejected.status)
      .toBe(401);

    const refreshed = await session.client.post(
      "/api/auth/refresh",
      {
        headers: {
          Cookie: "refreshToken=" + session.token
        }
      }
    );

    expect(refreshed.status)
      .toBe(200);

    const accessToken =
      extractAccessToken(refreshed);

    expect(accessToken.length)
      .toBeGreaterThan(0);

    console.log("PASS: Legitimate refresh remains available");
  });
});
