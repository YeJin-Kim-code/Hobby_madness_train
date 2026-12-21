import "reflect-metadata";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";
import { DataSource } from "typeorm";
import type { MigrationInterface } from "typeorm";

import {
  parseTestEnvironment
} from "./test-env.setup";

import {
  initializeSafeTestDatabase,
  assertSafeConnectedDatabase
} from "./test-db-safety.setup";

type MigrationClass = new () => MigrationInterface;

function loadMigrations(): MigrationClass[] {
  const directory = resolve(
    process.cwd(),
    "dist/migrations"
  );

  const files = readdirSync(directory)
    .filter(file => /^\d+-.*\.js$/.test(file))
    .sort();

  if (files.length === 0) {
    throw new Error("No compiled migrations found");
  }

  return files.map(file => {
    const moduleExports = require(
      resolve(directory, file)
    ) as Record<string, unknown>;

    const classes = Object.values(moduleExports)
      .filter(
        (value): value is MigrationClass =>
          typeof value === "function" &&
          typeof value.prototype?.up === "function" &&
          typeof value.prototype?.down === "function"
      );

    const migration = classes[0];

    if (classes.length !== 1 || !migration) {
      throw new Error(
        "Unexpected migration exports: " + file
      );
    }

    return migration;
  });
}

export async function initializeTestMigrations() {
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

  const migrations = loadMigrations();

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
    logging: false,

    migrations,
    migrationsTableName: "migrations",
    migrationsTransactionMode: "each"
  });

  try {
    await initializeSafeTestDatabase(
      source,
      raw
    );

    console.log(
      "PASS: Safe test database connected"
    );

    const tls = await source.query(
      "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
    );

    if (!tls[0]?.Value) {
      throw new Error(
        "Test database TLS is required"
      );
    }

    console.log("PASS: TLS verified");

    const pending = await source.showMigrations();

    console.log(
      "Registered migrations: " + migrations.length
    );

    console.log(
      "Pending migrations: " + pending
    );

    const applied = await source.runMigrations({
      transaction: "each"
    });

    console.log(
      "Applied migrations: " + applied.length
    );

    for (const migration of applied) {
      console.log(
        "APPLIED: " + migration.name
      );
    }

    if (await source.showMigrations()) {
      throw new Error(
        "Pending migrations remain"
      );
    }

    const identity = await source.query(
      "SELECT DATABASE() AS databaseName, " +
      "CURRENT_USER() AS accountName"
    );

    assertSafeConnectedDatabase(identity);

    const history = await source.query(
      "SELECT name FROM migrations ORDER BY id"
    ) as Array<{ name: string }>;

    const expectedNames = migrations
      .map(migration => new migration().name ??
        migration.name)
      .sort();

    const actualNames = history
      .map(row => row.name)
      .sort();

    if (
      JSON.stringify(actualNames) !==
      JSON.stringify(expectedNames)
    ) {
      throw new Error(
        "Migration history mismatch"
      );
    }

    console.log(
      "PASS: Migration history verified"
    );

    const tables = await source.query(
      "SELECT TABLE_NAME AS name " +
      "FROM INFORMATION_SCHEMA.TABLES " +
      "WHERE TABLE_SCHEMA = DATABASE() " +
      "AND TABLE_TYPE = 'BASE TABLE' " +
      "ORDER BY TABLE_NAME"
    ) as Array<{ name: string }>;

    console.log(
      "Test database tables: " + tables.length
    );

    for (const table of tables) {
      console.log("TABLE: " + table.name);
    }

    return {
      registered: migrations.length,
      applied: applied.length,
      tables: tables.length
    };
  } finally {
    if (source.isInitialized) {
      await source.destroy();

      console.log(
        "PASS: Test database connection closed"
      );
    }
  }
}

if (require.main === module) {
  initializeTestMigrations()
    .then(result => {
      console.log(
        "MIGRATION_RESULT=" +
        JSON.stringify(result)
      );
    })
    .catch(() => {
      console.error(
        "FAILED: Test migration initialization"
      );

      process.exitCode = 1;
    });
}
