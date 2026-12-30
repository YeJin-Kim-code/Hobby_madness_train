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

describe("Real application signup", () => {
  const runtime = useRealTestApplication();

  it("registers a new user through the real API", async () => {
    const client = runtime.createClient();
    const fixture = createUserFixture();

    const response = await client.post(
      "/api/auth/signup",
      {
        body: {
          email: fixture.email,
          nickname: fixture.nickname,
          password: fixture.password
        }
      }
    );

    console.log(
      "Signup HTTP status:",
      response.status
    );

    expect(response.status).toBe(201);

    expect(
      response.headers["content-type"]
    ).toMatch(/application\/json/);

    expect(response.text).not.toContain(
      fixture.password
    );

    expect(response.body).toEqual({
      message: "\uD68C\uC6D0\uAC00\uC785 \uC131\uACF5",
      data: {
        id: expect.any(Number),
        email: fixture.email,
        nickname: fixture.nickname,
        createdAt: expect.any(String)
      }
    });

    expect(response.body.data.id)
      .toBeGreaterThan(0);

    expect(
      Number.isNaN(
        Date.parse(response.body.data.createdAt)
      )
    ).toBe(false);

    expect(response.body.data)
      .not.toHaveProperty("password");

    expect(response.body.data)
      .not.toHaveProperty("passwordHash");

    expect(response.body.data)
      .not.toHaveProperty("accessToken");

    expect(response.body.data)
      .not.toHaveProperty("refreshToken");

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id, email, nickname FROM users WHERE email = ?",
        [fixture.email]
      );

    expect(rows).toHaveLength(1);

    expect(Number(rows[0].id))
      .toBe(response.body.data.id);

    expect(rows[0].email).toBe(
      fixture.email
    );

    expect(rows[0].nickname).toBe(
      fixture.nickname
    );

    expect(
      Number(rows[0].id)
    ).toBeGreaterThan(0);

    console.log(
      "PASS: Real signup and database persistence"
    );
  });

  it("registers independent users with distinct identities", async () => {
    const client = runtime.createClient();

    const first = createUserFixture();
    const second = createUserFixture();

    for (const fixture of [first, second]) {
      const response = await client.post(
        "/api/auth/signup",
        {
          body: {
            email: fixture.email,
            nickname: fixture.nickname,
            password: fixture.password
          }
        }
      );

      expect(response.status).toBe(201);
    }

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id, email FROM users WHERE email IN (?, ?)",
        [first.email, second.email]
      );

    expect(rows).toHaveLength(2);

    expect(
      new Set(
        rows.map(
          (row: { id: unknown }) => String(row.id)
        )
      ).size
    ).toBe(2);

    console.log(
      "PASS: Independent registered identities"
    );
  });

  it("starts each test with an empty user table", async () => {
    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT COUNT(*) AS total FROM users"
      );

    expect(
      Number(rows[0].total)
    ).toBe(0);

    console.log(
      "PASS: Test data isolation"
    );
  });
});
