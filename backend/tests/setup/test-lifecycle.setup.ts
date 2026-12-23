import "reflect-metadata";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";
import { DataSource } from "typeorm";
import type { QueryRunner } from "typeorm";

import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll
} from "vitest";

import {
  parseTestEnvironment
} from "./test-env.setup";

import {
  initializeSafeTestDatabase,
  assertSafeConnectedDatabase
} from "./test-db-safety.setup";

import {
  cleanTestDatabase
} from "./test-db-cleanup.setup";

export const TEST_LIFECYCLE_LOCK =
  "hobbystamp_test:lifecycle:v1";

export function createTestLifecycle() {
  const raw = parse(
    readFileSync(
      resolve(process.cwd(), ".env.test")
    )
  );

  const env = parseTestEnvironment(raw);

  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "Test lifecycle requires NODE_ENV=test"
    );
  }

  const source = new DataSource({
    type: "mysql",
    host: env.TEST_DB_HOST,
    port: Number(env.TEST_DB_PORT),
    database: env.TEST_DB_DATABASE,
    username: env.TEST_DB_USERNAME,
    password: env.TEST_DB_PASSWORD,

    ssl: {
      ca: readFileSync(
        "C:/ProgramData/MySQL/MySQL Server 8.0/Data/ca.pem"
      ),
      rejectUnauthorized: true
    },

    synchronize: false,
    dropSchema: false,
    migrationsRun: false,
    logging: false
  });

  let lockRunner: QueryRunner | undefined;
  let lockHeld = false;
  let ready = false;

  async function assertLockOwnership() {
    if (!lockRunner || !lockHeld) {
      throw new Error(
        "Test lifecycle lock is not held"
      );
    }

    const rows = await lockRunner.query(
      "SELECT " +
      "IS_USED_LOCK(?) = CONNECTION_ID() AS owned",
      [TEST_LIFECYCLE_LOCK]
    );

    if (Number(rows[0]?.owned) !== 1) {
      throw new Error(
        "Test lifecycle lock ownership lost"
      );
    }
  }

  async function clean() {
    if (!ready || !source.isInitialized) {
      throw new Error(
        "Test lifecycle is not ready"
      );
    }

    await assertLockOwnership();

    return cleanTestDatabase(
      source,
      raw
    );
  }

  async function close() {
    const failures: string[] = [];

    if (
      ready &&
      source.isInitialized &&
      lockHeld
    ) {
      try {
        await clean();
      } catch {
        failures.push("final cleanup");
      }
    }

    ready = false;

    if (lockRunner) {
      if (lockHeld) {
        try {
          const rows = await lockRunner.query(
            "SELECT RELEASE_LOCK(?) AS released",
            [TEST_LIFECYCLE_LOCK]
          );

          if (Number(rows[0]?.released) !== 1) {
            failures.push("lock release");
          }
        } catch {
          failures.push("lock release");
        }
      }

      lockHeld = false;

      try {
        await lockRunner.release();
      } catch {
        failures.push("query runner release");
      }

      lockRunner = undefined;
    }

    if (source.isInitialized) {
      try {
        await source.destroy();
      } catch {
        failures.push("database disconnect");
      }
    }

    if (failures.length > 0) {
      throw new Error(
        "Test lifecycle teardown failed: " +
        failures.join(", ")
      );
    }
  }

  async function start() {
    if (
      ready ||
      source.isInitialized ||
      lockRunner
    ) {
      throw new Error(
        "Test lifecycle already started"
      );
    }

    try {
      await initializeSafeTestDatabase(
        source,
        raw
      );

      lockRunner =
        source.createQueryRunner();

      await lockRunner.connect();

      const identity = await lockRunner.query(
        "SELECT DATABASE() AS databaseName, " +
        "CURRENT_USER() AS accountName"
      );

      assertSafeConnectedDatabase(identity);

      const tls = await lockRunner.query(
        "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
      );

      if (!tls[0]?.Value) {
        throw new Error(
          "Test lifecycle requires TLS"
        );
      }

      const rows = await lockRunner.query(
        "SELECT GET_LOCK(?, 5) AS acquired",
        [TEST_LIFECYCLE_LOCK]
      );

      if (Number(rows[0]?.acquired) !== 1) {
        throw new Error(
          "Test database lifecycle lock unavailable"
        );
      }

      lockHeld = true;
      ready = true;

      await clean();
    } catch {
      try {
        await close();
      } catch {
        throw new Error(
          "Test lifecycle startup and teardown failed"
        );
      }

      throw new Error(
        "Test lifecycle startup failed"
      );
    }
  }

  return Object.freeze({
    start,
    clean,
    close,

    getDataSource() {
      if (
        !ready ||
        !source.isInitialized
      ) {
        throw new Error(
          "Test database is not ready"
        );
      }

      return source;
    },

    isReady() {
      return ready &&
        source.isInitialized;
    },

    isConnected() {
      return source.isInitialized;
    }
  });
}

export function useTestDatabaseLifecycle() {
  const lifecycle =
    createTestLifecycle();

  beforeAll(async () => {
    await lifecycle.start();
  }, 30000);

  beforeEach(async () => {
    await lifecycle.clean();
  }, 30000);

  afterEach(async () => {
    if (lifecycle.isReady()) {
      await lifecycle.clean();
    }
  }, 30000);

  afterAll(async () => {
    await lifecycle.close();
  }, 30000);

  return lifecycle;
}
