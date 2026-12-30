import express from "express";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  useTestDatabaseLifecycle
} from "../setup/test-lifecycle.setup";

import {
  createHttpTestClient
} from "../helpers/http-client.helper";

import {
  createUserFixture,
  registerUserFixture
} from "../fixtures/user.factory";

import {
  submitHobbyFixture,
  submitRecordFixture,
  submitPostFixture
} from "../fixtures/domain.factory";

import {
  loginTestUser,
  refreshTestSession,
  logoutTestSession,
  findResponseCookie,
  isCookieExpired
} from "../helpers/auth-cookie.helper";

import {
  createAiProviderMock
} from "../helpers/ai-fault.helper";

import {
  TEST_DATA_TABLES
} from "../setup/test-db-cleanup.setup";

const COOKIE_NAME = "smoke_refresh";
const TOKEN_A = "header.payload.signature";
const TOKEN_B = "header.rotated.signature";

describe("Infrastructure smoke test", () => {
  const lifecycle =
    useTestDatabaseLifecycle();

  it("verifies actual database identity and migrations", async () => {
    const source =
      lifecycle.getDataSource();

    const identity = await source.query(
      "SELECT DATABASE() AS db, " +
      "CURRENT_USER() AS account"
    );

    expect(identity[0]?.db)
      .toBe("hobbystamp_test");

    expect(identity[0]?.account)
      .toMatch(/^hobbystamp_test_user@/);

    const migrations = await source.query(
      "SELECT COUNT(*) AS count FROM migrations"
    );

    expect(Number(migrations[0]?.count))
      .toBe(11);
  });

  it("verifies actual database TLS", async () => {
    const rows = await lifecycle
      .getDataSource()
      .query(
        "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
      );

    expect(rows[0]?.Value).toBeTruthy();
  });

  it("connects fixtures, HTTP, auth and AI helpers", async () => {
    const app = express();

    app.use(express.json());

    const user = createUserFixture();

    let registered = false;

    const mock = createAiProviderMock([
      {
        kind: "success",
        content: "Smoke test summary"
      }
    ]);

    app.post("/api/auth/signup", (req, res) => {
      if (
        req.body.email !== user.email ||
        req.body.password !== user.password ||
        req.body.nickname !== user.nickname
      ) {
        res.sendStatus(400);
        return;
      }

      registered = true;

      res.status(201).json({
        success: true
      });
    });

    app.post("/api/auth/login", (req, res) => {
      if (
        !registered ||
        req.body.email !== user.email ||
        req.body.password !== user.password
      ) {
        res.sendStatus(401);
        return;
      }

      res.cookie(
        COOKIE_NAME,
        "refresh-a",
        {
          httpOnly: true,
          sameSite: "lax",
          path: "/api/auth"
        }
      );

      res.json({
        data: {
          accessToken: TOKEN_A
        }
      });
    });

    app.post("/api/auth/refresh", (req, res) => {
      if (!req.get("Cookie")?.includes(
        COOKIE_NAME + "=refresh-a"
      )) {
        res.sendStatus(401);
        return;
      }

      res.cookie(
        COOKIE_NAME,
        "refresh-b",
        {
          httpOnly: true,
          path: "/api/auth"
        }
      );

      res.json({
        accessToken: TOKEN_B
      });
    });

    app.post("/api/auth/logout", (_req, res) => {
      res.clearCookie(
        COOKIE_NAME,
        {
          path: "/api/auth"
        }
      );

      res.sendStatus(200);
    });

    app.use("/api", (req, res, next) => {
      if (
        req.get("Authorization") !==
        "Bearer " + TOKEN_B
      ) {
        res.sendStatus(401);
        return;
      }

      next();
    });

    app.post("/api/hobbies", (req, res) => {
      res.status(201).json({
        data: {
          id: 123,
          name: req.body.name
        }
      });
    });

    app.post("/api/hobby-records", (req, res) => {
      if (
        req.body.hobbyId !== 123 ||
        !req.get("Idempotency-Key")
      ) {
        res.sendStatus(400);
        return;
      }

      res.status(201).json({
        data: {
          id: 456,
          hobbyId: req.body.hobbyId
        }
      });
    });

    app.post("/api/posts", (req, res) => {
      if (!req.get("Idempotency-Key")) {
        res.sendStatus(400);
        return;
      }

      res.status(201).json({
        data: {
          id: 789,
          title: req.body.title
        }
      });
    });

    app.post("/api/smoke/ai", async (_req, res) => {
      const result = await mock.generate();

      res.json({
        data: result
      });
    });

    const client =
      createHttpTestClient(app);

    const registration =
      await registerUserFixture(
        client,
        user
      );

    expect(registration.response.status)
      .toBe(201);

    const login = await loginTestUser(
      client,
      registration.fixture
    );

    expect(login.accessToken)
      .toBe(TOKEN_A);

    const loginCookie = findResponseCookie(
      login.response,
      COOKIE_NAME
    );

    expect(loginCookie.httpOnly)
      .toBe(true);

    const refresh =
      await refreshTestSession(client);

    expect(refresh.accessToken)
      .toBe(TOKEN_B);

    const refreshedCookie =
      findResponseCookie(
        refresh.response,
        COOKIE_NAME
      );

    expect(refreshedCookie.value)
      .not.toBe(loginCookie.value);

    const hobby = await submitHobbyFixture(
      client,
      refresh.accessToken
    );

    const hobbyId =
      hobby.response.body.data.id;

    expect(hobbyId).toBe(123);

    const record = await submitRecordFixture(
      client,
      refresh.accessToken,
      hobbyId
    );

    expect(record.response.body.data.hobbyId)
      .toBe(hobbyId);

    expect(record.idempotencyKey)
      .toBeTruthy();

    const post = await submitPostFixture(
      client,
      refresh.accessToken
    );

    expect(post.response.body.data.id)
      .toBe(789);

    expect(post.idempotencyKey)
      .not.toBe(record.idempotencyKey);

    const ai = await client.post(
      "/api/smoke/ai",
      {
        accessToken: refresh.accessToken
      }
    );

    expect(ai.status).toBe(200);

    expect(ai.body.data.content)
      .toBe("Smoke test summary");

    expect(mock.callCount())
      .toBe(1);

    expect(mock.pendingCount())
      .toBe(0);

    const logout =
      await logoutTestSession(
        client,
        refresh.accessToken
      );

    expect(isCookieExpired(
      findResponseCookie(
        logout,
        COOKIE_NAME
      )
    )).toBe(true);
  });

  it("fails closed when AI mock responses are exhausted", async () => {
    const mock = createAiProviderMock();

    await expect(mock.generate())
      .rejects.toThrow(
        "No AI mock scenario configured"
      );

    expect(mock.callCount())
      .toBe(1);
  });

  it("supports actual database writes and cleanup", async () => {
    const source =
      lifecycle.getDataSource();

    await source.query(
      "INSERT INTO rate_limit_counters " +
      "(scope, subject_hash, window_start, " +
      "request_count, expires_at) " +
      "VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3))",
      [
        "PUBLIC",
        "c".repeat(64),
        Math.floor(Date.now() / 1000),
        1
      ]
    );

    const before = await source.query(
      "SELECT COUNT(*) AS count " +
      "FROM rate_limit_counters"
    );

    expect(Number(before[0]?.count))
      .toBe(1);

    await lifecycle.clean();

    const after = await source.query(
      "SELECT COUNT(*) AS count " +
      "FROM rate_limit_counters"
    );

    expect(Number(after[0]?.count))
      .toBe(0);
  });

  it("verifies all data tables are empty", async () => {
    const source =
      lifecycle.getDataSource();

    expect(TEST_DATA_TABLES)
      .toHaveLength(15);

    for (const table of TEST_DATA_TABLES) {
      const rows = await source.query(
        "SELECT COUNT(*) AS count FROM " +
        table
      );

      expect(Number(rows[0]?.count))
        .toBe(0);
    }
  });
});
