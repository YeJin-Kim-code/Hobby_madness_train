import { randomBytes } from "node:crypto";
import type { DataSource } from "typeorm";
import {
  describe,
  expect,
  it,
  vi
} from "vitest";

import {
  assertSafeTestDatabaseOptions,
  assertSafeConnectedDatabase,
  initializeSafeTestDatabase
} from "../../setup/test-db-safety.setup";

const env = {
  NODE_ENV: "test",
  TEST_DB_HOST: "127.0.0.1",
  TEST_DB_PORT: "3306",
  TEST_DB_DATABASE: "hobbystamp_test",
  TEST_DB_USERNAME: "hobbystamp_test_user",
  TEST_DB_PASSWORD: randomBytes(24).toString("hex"),
  TEST_AI_MODE: "mock",
  TEST_JWT_SECRET: randomBytes(48).toString("hex")
};

function safeOptions() {
  return {
    type: "mysql",
    host: "127.0.0.1",
    port: 3306,
    database: "hobbystamp_test",
    username: "hobbystamp_test_user",
    password: env.TEST_DB_PASSWORD,
    synchronize: false,
    dropSchema: false,
    migrationsRun: false
  };
}

function safeRows() {
  return [{
    databaseName: "hobbystamp_test",
    accountName: "hobbystamp_test_user@localhost"
  }];
}

function mockDataSource(
  options: unknown = safeOptions(),
  rows: unknown = safeRows()
) {
  const state = {
    options,
    isInitialized: false,

    initialize: vi.fn(async () => {
      state.isInitialized = true;
    }),

    query: vi.fn(async (_sql: string) => rows),

    destroy: vi.fn(async () => {
      state.isInitialized = false;
    })
  };

  return {
    state,
    source: state as unknown as DataSource
  };
}

describe("Test database safety", () => {
  it("accepts only dedicated database options", () => {
    expect(() =>
      assertSafeTestDatabaseOptions(
        safeOptions(),
        env
      )
    ).not.toThrow();
  });

  const unsafeOptions = [
    ["type", "sqlite"],
    ["host", "localhost"],
    ["host", "example.rds.amazonaws.com"],
    ["port", 3307],
    ["database", "hobbystamp"],
    ["database", "hobbystamp_restore_st065"],
    ["database", "mysql"],
    ["username", "root"],
    ["username", "admin"],
    ["password", "WRONG_SECRET"],
    ["synchronize", true],
    ["dropSchema", true],
    ["migrationsRun", true],
    ["synchronize", undefined],
    ["dropSchema", undefined],
    ["migrationsRun", undefined],
    ["url", "mysql://example.invalid"],
    ["socketPath", "/tmp/mysql.sock"],
    ["replication", {}],
    ["extra", { database: "hobbystamp" }],
    ["driver", {}],
    ["connectorPackage", "custom-driver"]
  ] as const;

  it.each(unsafeOptions)(
    "rejects unsafe option %s",
    (field, value) => {
      expect(() =>
        assertSafeTestDatabaseOptions({
          ...safeOptions(),
          [field]: value
        }, env)
      ).toThrow(field);
    }
  );

  it("rejects invalid options objects", () => {
    expect(() =>
      assertSafeTestDatabaseOptions(null, env)
    ).toThrow();
  });

  it("rejects production execution", () => {
    expect(() =>
      assertSafeTestDatabaseOptions(
        safeOptions(),
        {
          ...env,
          NODE_ENV: "production"
        }
      )
    ).toThrow("NODE_ENV");
  });

  it("accepts verified database identity", () => {
    expect(() =>
      assertSafeConnectedDatabase(safeRows())
    ).not.toThrow();
  });

  it("accepts the explicit IPv4 test account", () => {
    expect(() =>
      assertSafeConnectedDatabase([{
        databaseName: "hobbystamp_test",
        accountName: "hobbystamp_test_user@127.0.0.1"
      }])
    ).not.toThrow();
  });

  it.each([
    "hobbystamp",
    "hobbystamp_restore_st065",
    "mysql",
    null
  ])("rejects connected database %s", databaseName => {
    expect(() =>
      assertSafeConnectedDatabase([{
        databaseName,
        accountName: "hobbystamp_test_user@localhost"
      }])
    ).toThrow();
  });

  it.each([
    "root@localhost",
    "admin@localhost",
    "hobbystamp_test_user@%",
    null
  ])("rejects connected account %s", accountName => {
    expect(() =>
      assertSafeConnectedDatabase([{
        databaseName: "hobbystamp_test",
        accountName
      }])
    ).toThrow();
  });

  it.each([
    null,
    [],
    [{}],
    [null],
    [{}, {}]
  ])("rejects malformed identity results", rows => {
    expect(() =>
      assertSafeConnectedDatabase(rows)
    ).toThrow();
  });

  it("blocks unsafe options before initialization", async () => {
    const { state, source } = mockDataSource({
      ...safeOptions(),
      database: "hobbystamp"
    });

    await expect(
      initializeSafeTestDatabase(source, env)
    ).rejects.toThrow("database");

    expect(state.initialize).not.toHaveBeenCalled();
    expect(state.query).not.toHaveBeenCalled();
  });

  it("verifies identity after initialization", async () => {
    const { state, source } = mockDataSource();

    await expect(
      initializeSafeTestDatabase(source, env)
    ).resolves.toBe(source);

    expect(state.initialize).toHaveBeenCalledTimes(1);

    expect(state.query).toHaveBeenCalledWith(
      "SELECT DATABASE() AS databaseName, " +
      "CURRENT_USER() AS accountName"
    );

    expect(state.destroy).not.toHaveBeenCalled();
  });

  it("closes a connection with incorrect identity", async () => {
    const { state, source } = mockDataSource(
      safeOptions(),
      [{
        databaseName: "hobbystamp",
        accountName: "root@localhost"
      }]
    );

    await expect(
      initializeSafeTestDatabase(source, env)
    ).rejects.toThrow(
      "Safe test database initialization failed"
    );

    expect(state.destroy).toHaveBeenCalledTimes(1);
    expect(state.isInitialized).toBe(false);
  });

  it("closes the connection when verification fails", async () => {
    const { state, source } = mockDataSource();

    state.query.mockRejectedValueOnce(
      new Error("PRIVATE_SENTINEL")
    );

    await expect(
      initializeSafeTestDatabase(source, env)
    ).rejects.toThrow(
      /^Safe test database initialization failed$/
    );

    expect(state.destroy).toHaveBeenCalledTimes(1);
  });

  it("rejects an already initialized data source", async () => {
    const { state, source } = mockDataSource();

    state.isInitialized = true;

    await expect(
      initializeSafeTestDatabase(source, env)
    ).rejects.toThrow("already");

    expect(state.initialize).not.toHaveBeenCalled();
    expect(state.query).not.toHaveBeenCalled();
  });

  it("does not expose database passwords", () => {
    const secret = "PRIVATE_PASSWORD_SENTINEL";

    expect(() =>
      assertSafeTestDatabaseOptions({
        ...safeOptions(),
        password: secret
      }, env)
    ).toThrow(
      /^Unsafe test database option: password$/
    );
  });
});
