import {
  describe,
  expect,
  it
} from "vitest";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

describe("Valid access token authentication", () => {
  const runtime = useRealTestApplication();

  async function issueCredentials() {
    const fixture = createUserFixture();

    const client = runtime.createClient();

    const signup = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(signup.status).toBe(201);

    const userId = Number(signup.body.data.id);

    expect(Number.isSafeInteger(userId))
      .toBe(true);

    expect(userId)
      .toBeGreaterThan(0);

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

    expect(Number(login.body.data.user.id))
      .toBe(userId);

    return {
      fixture,
      userId,
      client,
      accessToken: extractAccessToken(login)
    };
  }

  async function readSessions() {
    const rows: Record<string, unknown>[] =
      await runtime.getDataSource().query(
        "SELECT * FROM refresh_tokens ORDER BY id"
      );

    return rows;
  }

  const protectedPaths = [
    "/api/mypage",
    "/api/dashboard",
    "/api/hobbies",
    "/api/hobby-records",
    "/api/stamps"
  ] as const;

  it.each(protectedPaths)(
    "accepts a valid access token at %s",
    async (path) => {
      const session = await issueCredentials();

      const client = runtime.createClient();

      const response = await client.get(
        path,
        {
          accessToken: session.accessToken
        }
      );

      expect(response.status)
        .toBe(200);

      expect(response.body)
        .toBeDefined();

      console.log("PASS: Authenticated GET " + path);
    }
  );

  it("authenticates without a refresh cookie", async () => {
    const session = await issueCredentials();

    const freshClient =
      runtime.createClient();

    const response = await freshClient.get(
      "/api/mypage",
      {
        headers: {
          Authorization:
            "Bearer " + session.accessToken
        }
      }
    );

    expect(response.status)
      .toBe(200);

    console.log("PASS: Bearer-only authentication");
  });

  it("accepts repeated use of an unexpired access token", async () => {
    const session = await issueCredentials();

    const client = runtime.createClient();

    for (let index = 0; index < 5; index++) {
      const response = await client.get(
        "/api/mypage",
        {
          accessToken: session.accessToken
        }
      );

      expect(response.status)
        .toBe(200);
    }

    console.log("PASS: Repeated access token authentication");
  });

  it("authenticates independently issued user tokens", async () => {
    const first = await issueCredentials();
    const second = await issueCredentials();

    expect(first.userId)
      .not.toBe(second.userId);

    expect(
      first.accessToken === second.accessToken
    ).toBe(false);

    const firstClient = runtime.createClient();
    const secondClient = runtime.createClient();

    const firstResponse = await firstClient.get(
      "/api/mypage",
      {
        accessToken: first.accessToken
      }
    );

    const secondResponse = await secondClient.get(
      "/api/mypage",
      {
        accessToken: second.accessToken
      }
    );

    expect(firstResponse.status)
      .toBe(200);

    expect(secondResponse.status)
      .toBe(200);

    expect(
      firstResponse.text.includes(
        second.fixture.email
      )
    ).toBe(false);

    expect(
      secondResponse.text.includes(
        first.fixture.email
      )
    ).toBe(false);

    console.log("PASS: Independent user authentication");
  });

  it("accepts concurrent authenticated requests", async () => {
    const session = await issueCredentials();

    const responses = await Promise.all(
      Array.from(
        { length: 10 },
        () => runtime.createClient().get(
          "/api/mypage",
          {
            accessToken: session.accessToken
          }
        )
      )
    );

    expect(responses)
      .toHaveLength(10);

    expect(
      responses.map(response => response.status)
    ).toEqual(
      Array(10).fill(200)
    );

    console.log("PASS: 10 concurrent authenticated requests");
  });

  it("does not rotate or modify refresh sessions during protected reads", async () => {
    const session = await issueCredentials();

    const before = await readSessions();

    expect(before)
      .toHaveLength(1);

    const client = runtime.createClient();

    for (const path of protectedPaths) {
      const response = await client.get(
        path,
        {
          accessToken: session.accessToken
        }
      );

      expect(response.status)
        .toBe(200);

      expect(
        response.headers["set-cookie"]
      ).toBeUndefined();
    }

    const after = await readSessions();

    expect(after)
      .toHaveLength(1);

    expect(
      JSON.stringify(after) === JSON.stringify(before)
    ).toBe(true);

    console.log("PASS: Refresh session unchanged");
  });
});
