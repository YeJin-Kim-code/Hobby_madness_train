import express from "express";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  createUserFixture,
  createUserFixtures,
  createLoginPayload,
  registerUserFixture
} from "../../fixtures/user.factory";

import {
  createHttpTestClient
} from "../../helpers/http-client.helper";

describe("User fixture factory", () => {
  it("creates a test email", () => {
    const user = createUserFixture();

    expect(user.email).toMatch(
      /^test-[a-f0-9]{32}@example\.com$/
    );
  });

  it("creates a test nickname", () => {
    const user = createUserFixture();

    expect(user.nickname).toMatch(
      /^test[a-f0-9]{12}$/
    );
  });

  it("creates a strong test password", () => {
    const user = createUserFixture();

    expect(user.password.length)
      .toBeGreaterThanOrEqual(16);

    expect(user.password).toMatch(/[A-Z]/);
    expect(user.password).toMatch(/[a-z]/);
    expect(user.password).toMatch(/[0-9]/);
    expect(user.password).toMatch(/!/);
  });

  it("creates unique emails", () => {
    const users = createUserFixtures(100);

    expect(
      new Set(users.map(user => user.email)).size
    ).toBe(100);
  });

  it("creates unique nicknames", () => {
    const users = createUserFixtures(100);

    expect(
      new Set(users.map(user => user.nickname)).size
    ).toBe(100);
  });

  it("creates independent passwords", () => {
    const users = createUserFixtures(100);

    expect(
      new Set(users.map(user => user.password)).size
    ).toBe(100);
  });

  it("supports email overrides", () => {
    const user = createUserFixture({
      email: "override@example.com"
    });

    expect(user.email)
      .toBe("override@example.com");
  });

  it("supports nickname overrides", () => {
    const user = createUserFixture({
      nickname: "custom-user"
    });

    expect(user.nickname)
      .toBe("custom-user");
  });

  it("supports password overrides", () => {
    const user = createUserFixture({
      password: "CustomPassword9!"
    });

    expect(user.password)
      .toBe("CustomPassword9!");
  });

  it("preserves invalid values for validation tests", () => {
    const user = createUserFixture({
      email: "",
      nickname: "",
      password: ""
    });

    expect(user).toEqual({
      email: "",
      nickname: "",
      password: ""
    });
  });

  it("does not mutate overrides", () => {
    const overrides = {
      nickname: "custom-user"
    };

    createUserFixture(overrides);

    expect(overrides).toEqual({
      nickname: "custom-user"
    });
  });

  it("returns immutable fixture objects", () => {
    expect(
      Object.isFrozen(createUserFixture())
    ).toBe(true);
  });

  it("creates the requested number of users", () => {
    expect(createUserFixtures(3))
      .toHaveLength(3);
  });

  it("supports a single user", () => {
    expect(createUserFixtures(1))
      .toHaveLength(1);
  });

  it.each([
    0,
    -1,
    1.5,
    1001,
    NaN,
    Infinity
  ])("rejects invalid fixture count %s", count => {
    expect(() =>
      createUserFixtures(count)
    ).toThrow(
      "Fixture count must be between 1 and 1000"
    );
  });

  it("creates a login payload without nickname", () => {
    const user = createUserFixture();

    expect(createLoginPayload(user))
      .toEqual({
        email: user.email,
        password: user.password
      });
  });

  it("registers a user through the HTTP client", async () => {
    const app = express();

    app.use(express.json());

    let received: unknown;

    app.post("/api/auth/signup", (req, res) => {
      received = req.body;

      res.status(201).json({
        success: true
      });
    });

    const client = createHttpTestClient(app);

    const result = await registerUserFixture(
      client
    );

    expect(result.response.status).toBe(201);

    expect(received).toEqual(
      result.fixture
    );
  });

  it("supports HTTP 200 registration responses", async () => {
    const app = express();

    app.use(express.json());

    app.post("/api/auth/signup", (_req, res) => {
      res.status(200).json({
        success: true
      });
    });

    const result = await registerUserFixture(
      createHttpTestClient(app)
    );

    expect(result.response.status).toBe(200);
  });

  it("supports registration overrides", async () => {
    const app = express();

    app.use(express.json());

    app.post("/api/auth/signup", (req, res) => {
      res.status(201).json({
        nickname: req.body.nickname
      });
    });

    const result = await registerUserFixture(
      createHttpTestClient(app),
      {
        nickname: "custom-user"
      }
    );

    expect(result.fixture.nickname)
      .toBe("custom-user");

    expect(result.response.body.nickname)
      .toBe("custom-user");
  });

  it("rejects failed registration without exposing secrets", async () => {
    const app = express();

    app.use(express.json());

    app.post("/api/auth/signup", (req, res) => {
      res.status(400).json({
        internalValue: req.body.password
      });
    });

    await expect(
      registerUserFixture(
        createHttpTestClient(app),
        {
          password: "PRIVATE_SENTINEL"
        }
      )
    ).rejects.toThrow(
      /^Fixture registration failed: HTTP 400$/
    );
  });
});
