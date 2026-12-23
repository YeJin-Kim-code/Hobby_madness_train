import "reflect-metadata";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import {
  parseTestEnvironment
} from "./test-env.setup";

import {
  assertSafeTestDatabaseOptions,
  assertSafeConnectedDatabase,
  initializeSafeTestDatabase
} from "./test-db-safety.setup";

export const TEST_DATA_TABLES = Object.freeze([
  "ai_global_daily_usage",
  "ai_hobby_analysis_cache",
  "ai_hobby_data_revisions",
  "ai_request_locks",
  "ai_user_daily_usage",
  "comments",
  "hobbies",
  "hobby_records",
  "idempotency_records",
  "posts",
  "rate_limit_counters",
  "refresh_tokens",
  "stamps",
  "user_hobbies",
  "users"
] as const);

type ForeignKey = {
  childTable: string;
  parentTable: string;
};

function safeTableName(name: string): string {
  if (
    !(TEST_DATA_TABLES as readonly string[])
      .includes(name)
  ) {
    throw new Error(
      "Unexpected cleanup table"
    );
  }

  return name;
}

export function resolveCleanupOrder(
  foreignKeys: ForeignKey[]
): string[] {
  const remaining = new Set<string>(
    TEST_DATA_TABLES
  );

  const order: string[] = [];

  for (const key of foreignKeys) {
    safeTableName(key.childTable);
    safeTableName(key.parentTable);

    if (key.childTable === key.parentTable) {
      throw new Error(
        "Self-referencing foreign key requires review"
      );
    }
  }

  while (remaining.size > 0) {
    const candidates = [...remaining]
      .filter(table =>
        !foreignKeys.some(key =>
          key.parentTable === table &&
          remaining.has(key.childTable)
        )
      )
      .sort();

    if (candidates.length === 0) {
      throw new Error(
        "Circular foreign key dependency"
      );
    }

    for (const table of candidates) {
      order.push(table);
      remaining.delete(table);
    }
  }

  return order;
}

async function readCounts(
  manager: EntityManager
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};

  for (const table of TEST_DATA_TABLES) {
    const rows = await manager.query(
      "SELECT COUNT(*) AS count FROM " + table
    );

    counts[table] = Number(rows[0]?.count);
  }

  return counts;
}

export async function cleanTestDatabase(
  source: DataSource,
  raw: Record<string, string | undefined>
) {
  assertSafeTestDatabaseOptions(
    source.options,
    raw
  );

  if (!source.isInitialized) {
    throw new Error(
      "Test database is not initialized"
    );
  }

  return source.transaction(async manager => {
    const identity = await manager.query(
      "SELECT DATABASE() AS databaseName, " +
      "CURRENT_USER() AS accountName"
    );

    assertSafeConnectedDatabase(identity);

    const checks = await manager.query(
      "SELECT @@FOREIGN_KEY_CHECKS AS enabled"
    );

    if (Number(checks[0]?.enabled) !== 1) {
      throw new Error(
        "Foreign key checks must be enabled"
      );
    }

    const tables = await manager.query(
      "SELECT TABLE_NAME AS name " +
      "FROM INFORMATION_SCHEMA.TABLES " +
      "WHERE TABLE_SCHEMA = DATABASE() " +
      "AND TABLE_TYPE = 'BASE TABLE'"
    ) as Array<{ name: string }>;

    const expected = [
      ...TEST_DATA_TABLES,
      "migrations"
    ].sort();

    const actual = tables
      .map(row => row.name)
      .sort();

    if (
      JSON.stringify(actual) !==
      JSON.stringify(expected)
    ) {
      throw new Error(
        "Unexpected database schema"
      );
    }

    const historyBefore = await manager.query(
      "SELECT id, timestamp, name " +
      "FROM migrations ORDER BY id"
    );

    if (historyBefore.length === 0) {
      throw new Error(
        "Missing migration history"
      );
    }

    const foreignKeys = await manager.query(
      "SELECT DISTINCT " +
      "TABLE_NAME AS childTable, " +
      "REFERENCED_TABLE_NAME AS parentTable, " +
      "REFERENCED_TABLE_SCHEMA AS parentSchema " +
      "FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE " +
      "WHERE TABLE_SCHEMA = DATABASE() " +
      "AND REFERENCED_TABLE_NAME IS NOT NULL"
    ) as Array<ForeignKey & {
      parentSchema: string;
    }>;

    if (foreignKeys.some(key =>
      key.parentSchema !== "hobbystamp_test"
    )) {
      throw new Error(
        "Cross-database foreign key detected"
      );
    }

    const order = resolveCleanupOrder(
      foreignKeys
    );

    const before = await readCounts(manager);

    for (const table of order) {
      await manager.query(
        "DELETE FROM " + safeTableName(table)
      );
    }

    const after = await readCounts(manager);

    if (Object.values(after).some(
      count => count !== 0
    )) {
      throw new Error(
        "Test data cleanup incomplete"
      );
    }

    const historyAfter = await manager.query(
      "SELECT id, timestamp, name " +
      "FROM migrations ORDER BY id"
    );

    if (
      JSON.stringify(historyBefore) !==
      JSON.stringify(historyAfter)
    ) {
      throw new Error(
        "Migration history changed"
      );
    }

    return {
      tables: order.length,
      deleted: Object.values(before)
        .reduce((sum, count) => sum + count, 0),
      remaining: Object.values(after)
        .reduce((sum, count) => sum + count, 0),
      migrations: historyAfter.length,
      order
    };
  });
}

export async function runTestCleanup(
  verify = false
) {
  const raw = parse(
    readFileSync(
      resolve(process.cwd(), ".env.test")
    )
  );

  const env = parseTestEnvironment(raw);

  if (
    process.env.NODE_ENV !== undefined &&
    process.env.NODE_ENV !== "test"
  ) {
    throw new Error(
      "Unsafe process environment"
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

  try {
    await initializeSafeTestDatabase(
      source,
      raw
    );

    console.log(
      "PASS: Dedicated test database connected"
    );

    const tls = await source.query(
      "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
    );

    if (!tls[0]?.Value) {
      throw new Error(
        "TLS connection required"
      );
    }

    console.log("PASS: TLS verified");

    if (verify) {
      const counts = await readCounts(
        source.manager
      );

      if (Object.values(counts).some(
        count => count !== 0
      )) {
        throw new Error(
          "Verification requires an empty test database"
        );
      }

      await source.query(
        "INSERT INTO rate_limit_counters " +
        "(scope, subject_hash, window_start, " +
        "request_count, expires_at) " +
        "VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3))",
        [
          "PUBLIC",
          "a".repeat(64),
          Math.floor(Date.now() / 1000),
          1
        ]
      );

      console.log(
        "PASS: Temporary cleanup probe inserted"
      );
    }

    const result = await cleanTestDatabase(
      source,
      raw
    );

    if (verify && result.deleted !== 1) {
      throw new Error(
        "Unexpected cleanup probe count"
      );
    }

    console.log(
      "Cleanup order: " +
      result.order.join(" -> ")
    );

    console.log(
      "Data tables: " + result.tables
    );

    console.log(
      "Deleted rows: " + result.deleted
    );

    console.log(
      "Remaining rows: " + result.remaining
    );

    console.log(
      "Preserved migrations: " + result.migrations
    );

    console.log(
      "PASS: Test data cleanup completed"
    );

    return result;
  } finally {
    if (source.isInitialized) {
      await source.destroy();

      console.log(
        "PASS: Database connection closed"
      );
    }
  }
}

if (require.main === module) {
  runTestCleanup(
    process.argv.includes("--verify")
  )
    .then(result => {
      console.log(
        "CLEANUP_RESULT=" +
        JSON.stringify(result)
      );
    })
    .catch(() => {
      console.error(
        "FAILED: Safe test data cleanup"
      );

      process.exitCode = 1;
    });
}
