import {
  describe,
  expect,
  it
} from "vitest";

import jwt from "jsonwebtoken";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

describe("Access token claims and expiration", () => {
  const runtime = useRealTestApplication();

  const issuer = "hobbystamp-integration-test";
  const audience = "hobbystamp-test-client";
  const ttl = 900;

  async function issueToken() {
    const fixture = createUserFixture();
    const client = runtime.createClient();

    const signup = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(signup.status).toBe(201);

    const userId = Number(signup.body.data.id);

    const startedAt =
      Math.floor(Date.now() / 1000);

    const login = await client.post(
      "/api/auth/login",
      {
        body: {
          email: fixture.email,
          password: fixture.password
        }
      }
    );

    const finishedAt =
      Math.floor(Date.now() / 1000);

    expect(login.status).toBe(200);

    const token = extractAccessToken(login);

    const secret = process.env.JWT_SECRET;

    if (!secret || secret.length < 64) {
      throw new Error("Test JWT secret unavailable");
    }

    const decoded = jwt.decode(token, {
      complete: true
    });

    if (
      !decoded ||
      typeof decoded.payload !== "object"
    ) {
      throw new Error("Invalid JWT structure");
    }

    const payload = jwt.verify(
      token,
      secret,
      {
        algorithms: ["HS256"],
        issuer,
        audience
      }
    );

    if (typeof payload !== "object") {
      throw new Error("Invalid JWT payload");
    }

    return {
      token,
      secret,
      header: decoded.header,
      payload,
      fixture,
      userId,
      startedAt,
      finishedAt
    };
  }

  type IssuedToken =
    Awaited<ReturnType<typeof issueToken>>;

  function verifyAt(
    account: IssuedToken,
    timestamp: number
  ) {
    return jwt.verify(
      account.token,
      account.secret,
      {
        algorithms: ["HS256"],
        issuer,
        audience,
        clockTimestamp: timestamp,
        clockTolerance: 0
      }
    );
  }

  function expiration(account: IssuedToken) {
    const value = account.payload.exp;

    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value)
    ) {
      throw new Error("Invalid expiration claim");
    }

    return value;
  }

  it("issues a signed three-segment JWT", async () => {
    const account = await issueToken();

    expect(
      /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
        .test(account.token)
    ).toBe(true);

    expect(account.header.alg)
      .toBe("HS256");

    expect(account.header.typ)
      .toBe("JWT");

    console.log("PASS: Signed JWT structure");
  });

  it("contains the expected user identity", async () => {
    const account = await issueToken();

    const payload = account.payload;

    const identity =
      payload.sub ?? payload.userId;

    expect(
      typeof identity === "string" ||
      typeof identity === "number"
    ).toBe(true);

    expect(Number(identity))
      .toBe(account.userId);

    if (payload.userId !== undefined) {
      expect(Number(payload.userId))
        .toBe(account.userId);
    }

    if (payload.email !== undefined) {
      expect(payload.email)
        .toBe(account.fixture.email);
    }

    console.log("PASS: Token user identity");
  });

  it("contains the configured issuer", async () => {
    const account = await issueToken();

    expect(account.payload.iss)
      .toBe(issuer);

    console.log("PASS: Issuer claim");
  });

  it("contains the configured audience", async () => {
    const account = await issueToken();

    expect(account.payload.aud)
      .toBe(audience);

    console.log("PASS: Audience claim");
  });

  it("contains an accurate issued-at timestamp", async () => {
    const account = await issueToken();

    const issuedAt = account.payload.iat;

    expect(Number.isSafeInteger(issuedAt))
      .toBe(true);

    expect(issuedAt)
      .toBeGreaterThanOrEqual(account.startedAt);

    expect(issuedAt)
      .toBeLessThanOrEqual(account.finishedAt);

    console.log("PASS: Issued-at timestamp");
  });

  it("expires exactly 900 seconds after issuance", async () => {
    const account = await issueToken();

    const issuedAt = account.payload.iat;

    if (typeof issuedAt !== "number") {
      throw new Error("Missing issued-at claim");
    }

    expect(process.env.ACCESS_TOKEN_TTL_SECONDS)
      .toBe("900");

    expect(
      expiration(account) - issuedAt
    ).toBe(ttl);

    console.log("PASS: Access token TTL 900 seconds");
  });

  it("has a valid signature at issuance", async () => {
    const account = await issueToken();

    const issuedAt = account.payload.iat;

    if (typeof issuedAt !== "number") {
      throw new Error("Missing issued-at claim");
    }

    const verified = verifyAt(
      account,
      issuedAt
    );

    expect(verified)
      .toEqual(account.payload);

    console.log("PASS: Signature verification");
  });

  it("remains valid one second before expiration", async () => {
    const account = await issueToken();

    const verified = verifyAt(
      account,
      expiration(account) - 1
    );

    expect(verified)
      .toEqual(account.payload);

    console.log("PASS: Pre-expiration boundary");
  });

  it("expires at the exact expiration timestamp", async () => {
    const account = await issueToken();

    expect(() =>
      verifyAt(
        account,
        expiration(account)
      )
    ).toThrow(jwt.TokenExpiredError);

    console.log("PASS: Exact expiration boundary");
  });

  it("rejects verification after expiration", async () => {
    const account = await issueToken();

    expect(() =>
      verifyAt(
        account,
        expiration(account) + 1
      )
    ).toThrow(jwt.TokenExpiredError);

    console.log("PASS: Expired token rejected");
  });

  it("does not expose password or secret information", async () => {
    const account = await issueToken();

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT password FROM users WHERE id = ?",
        [account.userId]
      );

    expect(rows).toHaveLength(1);

    const hash: unknown = rows[0].password;

    if (typeof hash !== "string") {
      throw new Error("Stored password hash missing");
    }

    const serialized = JSON.stringify(
      account.payload
    );

    for (const value of [
      account.fixture.password,
      account.secret,
      hash
    ]) {
      expect(
        serialized.includes(value)
      ).toBe(false);
    }

    const forbiddenKeys = Object.keys(
      account.payload
    ).filter(key =>
      /password|secret|refresh.?token|api.?key/i
        .test(key)
    );

    expect(forbiddenKeys)
      .toHaveLength(0);

    console.log("PASS: Sensitive claims excluded");
  });

  it("keeps token identities isolated between users", async () => {
    const first = await issueToken();
    const second = await issueToken();

    expect(
      first.token === second.token
    ).toBe(false);

    expect(first.userId)
      .not.toBe(second.userId);

    const firstIdentity =
      first.payload.sub ??
      first.payload.userId;

    const secondIdentity =
      second.payload.sub ??
      second.payload.userId;

    expect(Number(firstIdentity))
      .toBe(first.userId);

    expect(Number(secondIdentity))
      .toBe(second.userId);

    expect(Number(firstIdentity))
      .not.toBe(Number(secondIdentity));

    console.log("PASS: Independent token identities");
  });
});
