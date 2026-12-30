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

type InvalidCase = {
  name: string;
  change: Record<string, unknown>;
  omit?: string;
};

describe("Real signup input and password policy", () => {
  const runtime = useRealTestApplication();

  const invalidCases: InvalidCase[] = [
    {
      name: "missing email",
      change: {},
      omit: "email"
    },
    {
      name: "missing password",
      change: {},
      omit: "password"
    },
    {
      name: "missing nickname",
      change: {},
      omit: "nickname"
    },
    {
      name: "empty email",
      change: { email: "" }
    },
    {
      name: "whitespace email",
      change: { email: "   " }
    },
    {
      name: "invalid email format",
      change: { email: "not-an-email" }
    },
    {
      name: "email without domain",
      change: { email: "user@" }
    },
    {
      name: "numeric email",
      change: { email: 123 }
    },
    {
      name: "null email",
      change: { email: null }
    },
    {
      name: "oversized email",
      change: {
        email: "a".repeat(243) + "@example.com"
      }
    },
    {
      name: "empty nickname",
      change: { nickname: "" }
    },
    {
      name: "whitespace nickname",
      change: { nickname: "   " }
    },
    {
      name: "oversized nickname",
      change: { nickname: "n".repeat(31) }
    },
    {
      name: "numeric nickname",
      change: { nickname: 123 }
    },
    {
      name: "null nickname",
      change: { nickname: null }
    },
    {
      name: "empty password",
      change: { password: "" }
    },
    {
      name: "seven character password",
      change: { password: "a".repeat(7) }
    },
    {
      name: "seventy-three character password",
      change: { password: "a".repeat(73) }
    },
    {
      name: "multibyte password above 72 bytes",
      change: {
        password: "\uAC00".repeat(25)
      }
    },
    {
      name: "emoji password above 72 bytes",
      change: {
        password: "\u{1F600}".repeat(19)
      }
    },
    {
      name: "numeric password",
      change: { password: 12345678 }
    },
    {
      name: "null password",
      change: { password: null }
    },
    {
      name: "array password",
      change: { password: ["password"] }
    },
    {
      name: "object password",
      change: {
        password: { value: "password" }
      }
    },
    {
      name: "unauthorized role field",
      change: { role: "admin" }
    },
    {
      name: "unauthorized isAdmin field",
      change: { isAdmin: true }
    },
    {
      name: "unauthorized id field",
      change: { id: 1 }
    },
    {
      name: "unauthorized passwordHash field",
      change: { passwordHash: "fake-hash" }
    },
    {
      name: "unauthorized createdAt field",
      change: {
        createdAt: "2026-01-01"
      }
    }
  ];

  async function expectEmptyUsers() {
    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT COUNT(*) AS total FROM users"
      );

    expect(
      Number(rows[0].total)
    ).toBe(0);
  }

  it.each(invalidCases)(
    "rejects $name without creating an account",
    async ({ change, omit }) => {
      const client = runtime.createClient();
      const fixture = createUserFixture();

      const body: Record<string, unknown> = {
        ...fixture,
        ...change
      };

      if (omit !== undefined) {
        delete body[omit];
      }

      const response = await client.post(
        "/api/auth/signup",
        { body }
      );

      expect(response.status).toBe(400);

      expect(response.body).toMatchObject({
        success: false,
        code: "VALIDATION_ERROR"
      });

      expect(response.body)
        .not.toHaveProperty("data");

      expect(response.headers["set-cookie"])
        .toBeUndefined();

      expect(response.text)
        .not.toContain(fixture.password);

      await expectEmptyUsers();
    }
  );

  const validPasswords = [
    {
      name: "minimum eight characters",
      password: "a".repeat(8)
    },
    {
      name: "maximum 72 ASCII bytes",
      password: "a".repeat(72)
    },
    {
      name: "maximum 72 Korean UTF-8 bytes",
      password: "\uAC00".repeat(24)
    },
    {
      name: "maximum 72 emoji UTF-8 bytes",
      password: "\u{1F600}".repeat(18)
    },
    {
      name: "password with surrounding spaces",
      password: "  secret123  "
    }
  ];

  it.each(validPasswords)(
    "accepts $name",
    async ({ password }) => {
      const client = runtime.createClient();

      const fixture = createUserFixture({
        password
      });

      const response = await client.post(
        "/api/auth/signup",
        { body: fixture }
      );

      expect(response.status).toBe(201);

      expect(response.body.data.email)
        .toBe(fixture.email);

      expect(response.body.data)
        .not.toHaveProperty("password");

      const rows = await runtime
        .getDataSource()
        .query(
          "SELECT id FROM users WHERE email = ?",
          [fixture.email]
        );

      expect(rows).toHaveLength(1);
    }
  );

  it("trims email and nickname before persistence", async () => {
    const client = runtime.createClient();
    const fixture = createUserFixture();

    const response = await client.post(
      "/api/auth/signup",
      {
        body: {
          ...fixture,
          email: "  " + fixture.email + "  ",
          nickname: "  " + fixture.nickname + "  "
        }
      }
    );

    expect(response.status).toBe(201);

    expect(response.body.data.email)
      .toBe(fixture.email);

    expect(response.body.data.nickname)
      .toBe(fixture.nickname);

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT email, nickname FROM users"
      );

    expect(rows).toHaveLength(1);

    expect(rows[0].email)
      .toBe(fixture.email);

    expect(rows[0].nickname)
      .toBe(fixture.nickname);
  });

  it.each([1, 30])(
    "accepts nickname length %i",
    async length => {
      const client = runtime.createClient();

      const fixture = createUserFixture({
        nickname: "n".repeat(length)
      });

      const response = await client.post(
        "/api/auth/signup",
        { body: fixture }
      );

      expect(response.status).toBe(201);

      expect(response.body.data.nickname)
        .toBe(fixture.nickname);
    }
  );

  it("allows valid signup after rejected input", async () => {
    const client = runtime.createClient();
    const fixture = createUserFixture();

    const invalid = await client.post(
      "/api/auth/signup",
      {
        body: {
          ...fixture,
          password: "short"
        }
      }
    );

    expect(invalid.status).toBe(400);

    await expectEmptyUsers();

    const valid = await client.post(
      "/api/auth/signup",
      { body: fixture }
    );

    expect(valid.status).toBe(201);

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id FROM users WHERE email = ?",
        [fixture.email]
      );

    expect(rows).toHaveLength(1);
  });
});
