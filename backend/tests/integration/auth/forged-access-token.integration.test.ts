import {
  describe,
  expect,
  it
} from "vitest";

import {
  createHmac,
  randomBytes
} from "node:crypto";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

describe("Forged access token protection", () => {
  const runtime = useRealTestApplication();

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
      accessToken: extractAccessToken(login)
    };
  }

  function splitToken(token: string) {
    const [header, payload, signature] =
      token.split(".");

    if (!header || !payload || !signature) {
      throw new Error("Invalid test JWT structure");
    }

    return { header, payload, signature };
  }

  function decodeSegment(
    segment: string
  ): Record<string, unknown> {
    return JSON.parse(
      Buffer.from(segment, "base64url")
        .toString("utf8")
    );
  }

  function encodeSegment(
    value: Record<string, unknown>
  ): string {
    return Buffer.from(
      JSON.stringify(value),
      "utf8"
    ).toString("base64url");
  }

  function changePayload(
    token: string,
    changes: Record<string, unknown>
  ): string {
    const parts = splitToken(token);

    const payload = encodeSegment({
      ...decodeSegment(parts.payload),
      ...changes
    });

    return [
      parts.header,
      payload,
      parts.signature
    ].join(".");
  }

  function changeHeader(
    token: string,
    changes: Record<string, unknown>
  ): string {
    const parts = splitToken(token);

    const header = encodeSegment({
      ...decodeSegment(parts.header),
      ...changes
    });

    return [
      header,
      parts.payload,
      parts.signature
    ].join(".");
  }

  function changeSignature(
    token: string
  ): string {
    const parts = splitToken(token);

    const bytes = Buffer.from(
      parts.signature,
      "base64url"
    );

    const first = bytes[0];

    if (first === undefined) {
      throw new Error("Missing signature bytes");
    }

    bytes[0] = first ^ 1;

    return [
      parts.header,
      parts.payload,
      bytes.toString("base64url")
    ].join(".");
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
    path = "/api/mypage"
  ) {
    const response = await runtime.createClient().get(
      path,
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

  it("rejects a modified signature", async () => {
    const session = await issueCredentials();

    const forged = changeSignature(
      session.accessToken
    );

    expect(
      forged === session.accessToken
    ).toBe(false);

    await expectRejected(forged);

    console.log("PASS: Signature tampering rejected");
  });

  it("rejects a modified user identity", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const parts = splitToken(first.accessToken);

    const claims = decodeSegment(parts.payload);

    const changes: Record<string, unknown> = {};

    if ("userId" in claims) {
      changes.userId = second.userId;
    }

    if ("sub" in claims) {
      changes.sub =
        typeof claims.sub === "number"
          ? second.userId
          : String(second.userId);
    }

    expect(Object.keys(changes).length)
      .toBeGreaterThan(0);

    const forged = changePayload(
      first.accessToken,
      changes
    );

    await expectRejected(forged);

    await expectValid(first.accessToken);
    await expectValid(second.accessToken);

    console.log("PASS: User impersonation rejected");
  });

  const payloadCases: [
    string,
    Record<string, unknown>
  ][] = [
    [
      "email",
      { email: "forged-user@example.com" }
    ],
    [
      "issuer",
      { iss: "untrusted-issuer" }
    ],
    [
      "audience",
      { aud: "untrusted-audience" }
    ],
    [
      "expiration",
      { exp: 4102444800 }
    ],
    [
      "privilege",
      { role: "admin", isAdmin: true }
    ]
  ];

  it.each(payloadCases)(
    "rejects modified payload: %s",
    async (label, changes) => {
      const session = await issueCredentials();

      const forged = changePayload(
        session.accessToken,
        changes
      );

      expect(
        forged === session.accessToken
      ).toBe(false);

      await expectRejected(forged);

      console.log(
        "PASS: Payload tampering rejected: " + label
      );
    }
  );

  it("rejects a token signed with an unrelated secret", async () => {
    const session = await issueCredentials();

    const parts = splitToken(
      session.accessToken
    );

    const signingInput =
      parts.header + "." + parts.payload;

    const signature = createHmac(
      "sha256",
      randomBytes(64)
    )
      .update(signingInput)
      .digest("base64url");

    const forged =
      signingInput + "." + signature;

    await expectRejected(forged);

    console.log("PASS: Untrusted signing key rejected");
  });

  it.each([
    "none",
    "HS384",
    "HS512",
    "RS256"
  ])(
    "rejects a modified algorithm header: %s",
    async (algorithm) => {
      const session = await issueCredentials();

      const forged = changeHeader(
        session.accessToken,
        { alg: algorithm }
      );

      await expectRejected(forged);

      console.log(
        "PASS: Algorithm tampering rejected: " + algorithm
      );
    }
  );

  it("rejects a signature copied from another user", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    const firstParts = splitToken(
      first.accessToken
    );

    const secondParts = splitToken(
      second.accessToken
    );

    expect(
      firstParts.signature === secondParts.signature
    ).toBe(false);

    const forged = [
      firstParts.header,
      firstParts.payload,
      secondParts.signature
    ].join(".");

    await expectRejected(forged);

    console.log("PASS: Cross-user signature rejected");
  });

  it.each([
    "/api/mypage",
    "/api/dashboard",
    "/api/hobbies",
    "/api/hobby-records",
    "/api/stamps"
  ])(
    "rejects forged credentials at %s",
    async (path) => {
      const session = await issueCredentials();

      await expectRejected(
        changeSignature(session.accessToken),
        path
      );

      console.log(
        "PASS: Forged token rejected at " + path
      );
    }
  );

  it("preserves existing sessions after forged requests", async () => {
    const session = await issueCredentials();

    const before = await readSessions();

    expect(before).toHaveLength(1);

    await expectRejected(
      changeSignature(session.accessToken)
    );

    await expectRejected(
      changePayload(
        session.accessToken,
        { role: "admin" }
      )
    );

    const after = await readSessions();

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    await expectValid(session.accessToken);

    console.log("PASS: Legitimate session preserved");
  });

  it("rejects a forged token at a protected mutation endpoint", async () => {
    const session = await issueCredentials();

    const forged = changeSignature(
      session.accessToken
    );

    const before = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS count FROM hobby_records"
    );

    const response = await runtime.createClient().post(
      "/api/hobby-records",
      {
        accessToken: forged,
        body: {
          hobbyId: 1,
          title: "Unauthorized record",
          content: "Test content",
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

    console.log("PASS: Forged mutation rejected");
  });
});
