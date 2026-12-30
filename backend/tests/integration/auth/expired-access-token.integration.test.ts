import {
  describe,
  expect,
  it,
  vi
} from "vitest";

import {
  createRequire
} from "node:module";

import path from "node:path";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

describe("Expired access token protection", () => {
  const runtime = useRealTestApplication();

  const nativeRequire = createRequire(
    path.resolve("package.json")
  );

  const jwt = nativeRequire(
    "jsonwebtoken"
  ) as typeof import("jsonwebtoken");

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
      userId: Number(signup.body.data.id),
      email: fixture.email,
      accessToken: extractAccessToken(login)
    };
  }

  function createTimedToken(
    identity: {
      userId: number;
      email: string;
    },
    expiration: number
  ): string {
    if (process.env.NODE_ENV !== "test") {
      throw new Error("Test environment required");
    }

    const source = runtime.getDataSource();

    if (
      source.options.database !== "hobbystamp_test"
    ) {
      throw new Error("Unsafe test database");
    }

    const secret = process.env.JWT_SECRET;
    const issuer = process.env.JWT_ISSUER;
    const audience = process.env.JWT_AUDIENCE;

    const ttl = Number(
      process.env.ACCESS_TOKEN_TTL_SECONDS
    );

    if (
      !secret ||
      issuer !== "hobbystamp-integration-test" ||
      audience !== "hobbystamp-test-client" ||
      ttl !== 900
    ) {
      throw new Error("Unexpected test JWT configuration");
    }

    const token = jwt.sign(
      {
        userId: identity.userId,
        email: identity.email,
        tokenType: "access",
        iat: expiration - ttl,
        exp: expiration
      },
      secret,
      {
        algorithm: "HS256",
        issuer,
        audience,
        subject: String(identity.userId)
      }
    );

    const verified = jwt.verify(
      token,
      secret,
      {
        algorithms: ["HS256"],
        issuer,
        audience,
        ignoreExpiration: true
      }
    );

    expect(typeof verified).toBe("object");

    if (typeof verified === "string") {
      throw new Error("Unexpected JWT payload");
    }

    expect(verified.exp).toBe(expiration);
    expect(verified.iat).toBe(expiration - ttl);
    expect(verified.userId).toBe(identity.userId);

    return token;
  }

  async function readSessions() {
    const rows: Record<string, unknown>[] =
      await runtime.getDataSource().query(
        "SELECT * FROM refresh_tokens ORDER BY id"
      );

    return rows;
  }

  async function expectRejected(
    token: string,
    endpoint = "/api/mypage"
  ) {
    const response = await runtime.createClient().get(
      endpoint,
      { accessToken: token }
    );

    expect(response.status).toBe(401);

    expect(response.body.success)
      .toBe(false);

    expect(response.body.code)
      .toBe("INVALID_TOKEN");

    expect(response.body)
      .not.toHaveProperty("data");

    expect(response.body)
      .not.toHaveProperty("accessToken");

    expect(response.headers["set-cookie"])
      .toBeUndefined();

    expect(response.text.includes(token))
      .toBe(false);
  }

  async function expectValid(token: string) {
    const response = await runtime.createClient().get(
      "/api/mypage",
      { accessToken: token }
    );

    expect(response.status).toBe(200);
  }

  async function atTime(
    timestamp: number,
    operation: () => Promise<void>
  ) {
    const clock = vi.spyOn(Date, "now")
      .mockReturnValue(timestamp * 1000);

    try {
      await operation();
    } finally {
      clock.mockRestore();
    }
  }

  it("accepts a signed token one second before expiration", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now + 1
    );

    await atTime(now, async () => {
      await expectValid(token);
    });

    console.log("PASS: One second before expiration");
  });

  it("rejects a signed token at its exact expiration timestamp", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now
    );

    await atTime(now, async () => {
      await expectRejected(token);
    });

    console.log("PASS: Exact expiration boundary");
  });

  it("rejects a signed token one second after expiration", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now - 1
    );

    await atTime(now, async () => {
      await expectRejected(token);
    });

    console.log("PASS: Expiration plus one second");
  });

  it("rejects a token expired for seven days", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now - 604800
    );

    await expectRejected(token);

    console.log("PASS: Long-expired token rejected");
  });

  it.each([
    "/api/mypage",
    "/api/dashboard",
    "/api/hobbies",
    "/api/hobby-records",
    "/api/stamps"
  ])(
    "rejects expired credentials at %s",
    async (endpoint) => {
      const identity = await issueCredentials();

      const now = Math.floor(Date.now() / 1000);

      const token = createTimedToken(
        identity,
        now - 60
      );

      await expectRejected(
        token,
        endpoint
      );

      console.log(
        "PASS: Expired token rejected at " + endpoint
      );
    }
  );

  it("rejects expired credentials at a protected mutation endpoint", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now - 60
    );

    const before = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS count FROM hobby_records"
    );

    const response = await runtime.createClient().post(
      "/api/hobby-records",
      {
        accessToken: token,
        body: {
          hobbyId: 1,
          title: "Expired token record",
          content: "Unauthorized test content",
          activityDate: "2026-12-17",
          goalAchieved: true
        }
      }
    );

    expect(response.status).toBe(401);

    expect(response.body.code)
      .toBe("INVALID_TOKEN");

    const after = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS count FROM hobby_records"
    );

    expect(after).toEqual(before);

    console.log("PASS: Expired mutation rejected");
  });

  it("preserves refresh sessions after expired access token requests", async () => {
    const identity = await issueCredentials();

    const before = await readSessions();

    expect(before).toHaveLength(1);

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now - 60
    );

    await expectRejected(token);

    await expectRejected(
      token,
      "/api/dashboard"
    );

    const after = await readSessions();

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    console.log("PASS: Refresh session preserved");
  });

  it("continues accepting a valid token after expired token rejection", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const token = createTimedToken(
      identity,
      now - 60
    );

    await expectRejected(token);

    await expectValid(
      identity.accessToken
    );

    console.log("PASS: Valid authentication remains available");
  });

  it("rejects the same token once its expiration boundary is reached", async () => {
    const identity = await issueCredentials();

    const now = Math.floor(Date.now() / 1000);

    const expiration = now + 1;

    const token = createTimedToken(
      identity,
      expiration
    );

    await atTime(now, async () => {
      await expectValid(token);
    });

    await atTime(expiration, async () => {
      await expectRejected(token);
    });

    await atTime(expiration + 1, async () => {
      await expectRejected(token);
    });

    console.log("PASS: Valid-to-expired transition");
  });
});
