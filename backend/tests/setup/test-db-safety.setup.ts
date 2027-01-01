import type { DataSource } from "typeorm";
import {
  parseTestEnvironment
} from "./test-env.setup";

export const TEST_DATABASE = "hobbystamp_test";
export const TEST_DATABASE_USER = "hobbystamp_test_user";

export function assertSafeTestDatabaseOptions(
  options: unknown,
  env: Record<string, string | undefined>
): void {
  const config = parseTestEnvironment(env);

  if (
    typeof options !== "object" ||
    options === null
  ) {
    throw new Error("Invalid test database options");
  }

  const value = options as Record<string, unknown>;

  const expected: Record<string, unknown> = {
    type: "mysql",
    host: config.TEST_DB_HOST,
    port: Number(config.TEST_DB_PORT),
    database: TEST_DATABASE,
    username: TEST_DATABASE_USER,
    password: config.TEST_DB_PASSWORD,
    synchronize: false,
    dropSchema: false,
    migrationsRun: false
  };

  for (const [field, required] of Object.entries(expected)) {
    if (value[field] !== required) {
      throw new Error(
        "Unsafe test database option: " + field
      );
    }
  }

  for (const field of [
    "url",
    "socketPath",
    "replication",
    "extra",
    "driver",
    "connectorPackage"
  ]) {
    if (value[field] !== undefined) {
      throw new Error(
        "Unsafe test database override: " + field
      );
    }
  }
}


export function getAllowedTestDatabaseAccounts(
  env?: Record<string, string | undefined>
): readonly string[] {
  let allowDockerAccount = false;

  if (env !== undefined) {
    parseTestEnvironment(env);
    const flag = env.TEST_DB_ALLOW_DOCKER_ACCOUNT;
    if (flag !== undefined && flag !== "true" && flag !== "false") {
      throw new Error("Invalid Docker account policy");
    }
    allowDockerAccount = flag === "true";
  }

  const accounts = [
    TEST_DATABASE_USER + "@localhost",
    TEST_DATABASE_USER + "@127.0.0.1"
  ];

  if (allowDockerAccount) {
    accounts.push(TEST_DATABASE_USER + "@%");
  }

  return Object.freeze(accounts);
}

export function assertSafeConnectedDatabase(
  rows: unknown,
  env?: Record<string, string | undefined>
): void {

  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    typeof rows[0] !== "object" ||
    rows[0] === null
  ) {
    throw new Error(
      "Unable to verify connected test database"
    );
  }

  const row = rows[0] as Record<string, unknown>;

  if (row.databaseName !== TEST_DATABASE) {
    throw new Error(
      "Connected database is not the test database"
    );
  }

  if (typeof row.accountName !== "string" || !getAllowedTestDatabaseAccounts(env).includes(row.accountName)) {
    throw new Error(
      "Connected account is not the test account"
    );
  }
}

export async function initializeSafeTestDatabase(
  dataSource: DataSource,
  env: Record<string, string | undefined>
): Promise<DataSource> {
  assertSafeTestDatabaseOptions(
    dataSource.options,
    env
  );

  if (dataSource.isInitialized) {
    throw new Error(
      "Test database must not already be initialized"
    );
  }

  try {
    await dataSource.initialize();

    const rows: unknown = await dataSource.query(
      "SELECT DATABASE() AS databaseName, " +
      "CURRENT_USER() AS accountName"
    );

    assertSafeConnectedDatabase(rows, env);

    return dataSource;
  } catch {
    if (dataSource.isInitialized) {
      try {
        await dataSource.destroy();
      } catch {
        throw new Error(
          "Test database verification and cleanup failed"
        );
      }
    }

    throw new Error(
      "Safe test database initialization failed"
    );
  }
}
