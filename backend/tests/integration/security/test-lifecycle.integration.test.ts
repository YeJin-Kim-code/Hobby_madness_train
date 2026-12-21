import {
  describe,
  expect,
  it,
  afterAll
} from "vitest";

import {
  createTestLifecycle,
  useTestDatabaseLifecycle,
  TEST_LIFECYCLE_LOCK
} from "../../setup/test-lifecycle.setup";

import {
  TEST_DATA_TABLES
} from "../../setup/test-db-cleanup.setup";

describe("Test database lifecycle", () => {
  const lifecycle =
    useTestDatabaseLifecycle();

  async function probeCount() {
    const rows = await lifecycle
      .getDataSource()
      .query(
        "SELECT COUNT(*) AS count " +
        "FROM rate_limit_counters"
      );

    return Number(rows[0]?.count);
  }

  it("connects to the dedicated database", async () => {
    expect(lifecycle.isReady()).toBe(true);

    const rows = await lifecycle
      .getDataSource()
      .query(
        "SELECT DATABASE() AS databaseName, " +
        "CURRENT_USER() AS accountName"
      );

    expect(rows[0]?.databaseName)
      .toBe("hobbystamp_test");

    expect(rows[0]?.accountName)
      .toMatch(/^hobbystamp_test_user@/);
  });

  it("holds the lifecycle advisory lock", async () => {
    const rows = await lifecycle
      .getDataSource()
      .query(
        "SELECT IS_FREE_LOCK(?) AS free",
        [TEST_LIFECYCLE_LOCK]
      );

    expect(Number(rows[0]?.free))
      .toBe(0);
  });

  it("prevents another connection from acquiring the lock", async () => {
    const runner = lifecycle
      .getDataSource()
      .createQueryRunner();

    await runner.connect();

    try {
      const rows = await runner.query(
        "SELECT GET_LOCK(?, 0) AS acquired",
        [TEST_LIFECYCLE_LOCK]
      );

      expect(Number(rows[0]?.acquired))
        .toBe(0);
    } finally {
      await runner.release();
    }
  });

  it("starts each test with empty data tables", async () => {
    const source =
      lifecycle.getDataSource();

    for (const table of TEST_DATA_TABLES) {
      const rows = await source.query(
        "SELECT COUNT(*) AS count FROM " +
        table
      );

      expect(Number(rows[0]?.count))
        .toBe(0);
    }
  });

  it("supports temporary database writes", async () => {
    const source =
      lifecycle.getDataSource();

    await source.query(
      "INSERT INTO rate_limit_counters " +
      "(scope, subject_hash, window_start, " +
      "request_count, expires_at) " +
      "VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3))",
      [
        "PUBLIC",
        "b".repeat(64),
        Math.floor(Date.now() / 1000),
        1
      ]
    );

    expect(await probeCount()).toBe(1);
  });

  it("removes data left by the previous test", async () => {
    expect(await probeCount()).toBe(0);
  });

  it("preserves migration history", async () => {
    const rows = await lifecycle
      .getDataSource()
      .query(
        "SELECT COUNT(*) AS count " +
        "FROM migrations"
      );

    expect(Number(rows[0]?.count))
      .toBe(11);
  });

  it("rejects duplicate lifecycle startup", async () => {
    await expect(
      lifecycle.start()
    ).rejects.toThrow(
      "Test lifecycle already started"
    );

    expect(lifecycle.isReady()).toBe(true);
  });

  afterAll(async () => {
    await lifecycle.close();

    expect(lifecycle.isConnected())
      .toBe(false);

    expect(lifecycle.isReady())
      .toBe(false);

    console.log(
      "PASS: Lifecycle database disconnected"
    );
  }, 30000);
});

describe("Lifecycle restart and teardown", () => {
  it("releases the lock and allows a new lifecycle", async () => {
    const first = createTestLifecycle();
    const second = createTestLifecycle();

    try {
      await first.start();

      expect(first.isConnected())
        .toBe(true);

      await first.close();

      expect(first.isConnected())
        .toBe(false);

      await second.start();

      expect(second.isReady())
        .toBe(true);
    } finally {
      await first.close();
      await second.close();
    }

    expect(second.isConnected())
      .toBe(false);
  }, 30000);

  it("rejects access before initialization", () => {
    const lifecycle =
      createTestLifecycle();

    expect(() =>
      lifecycle.getDataSource()
    ).toThrow(
      "Test database is not ready"
    );
  });

  it("supports repeated teardown safely", async () => {
    const lifecycle =
      createTestLifecycle();

    await lifecycle.start();

    await lifecycle.close();
    await lifecycle.close();

    expect(lifecycle.isConnected())
      .toBe(false);
  }, 30000);
});
