import { describe, expect, it } from "vitest";
import { assertSafeConnectedDatabase } from "../../setup/test-db-safety.setup";

const env = {
  NODE_ENV: "test",
  TEST_DB_HOST: "127.0.0.1",
  TEST_DB_PORT: "3306",
  TEST_DB_DATABASE: "hobbystamp_test",
  TEST_DB_USERNAME: "hobbystamp_test_user",
  TEST_DB_PASSWORD: "test-only-password-123456",
  TEST_AI_MODE: "mock",
  TEST_JWT_SECRET: "0123456789abcdef".repeat(4),
  TEST_DB_ALLOW_DOCKER_ACCOUNT: "true"
};

const rows = (accountName: string,
  databaseName = "hobbystamp_test") =>
  [{ databaseName, accountName }];

describe("Explicit Docker account policy", () => {
  it("denies Docker account by default", () => {
    expect(() => assertSafeConnectedDatabase(rows("hobbystamp_test_user@%"))).toThrow();
  });
  it("denies explicitly disabled Docker account", () => {
    expect(() => assertSafeConnectedDatabase(rows("hobbystamp_test_user@%"), { ...env, TEST_DB_ALLOW_DOCKER_ACCOUNT: "false" })).toThrow();
  });
  it("accepts explicitly enabled test account", () => {
    expect(() => assertSafeConnectedDatabase(rows("hobbystamp_test_user@%"), env)).not.toThrow();
  });
  it.each(["root@%", "other_user@%", "hobbystamp_test_user@%extra"])("rejects %s", account => {
    expect(() => assertSafeConnectedDatabase(rows(account), env)).toThrow();
  });
  it("rejects non-test database", () => {
    expect(() => assertSafeConnectedDatabase(rows("hobbystamp_test_user@%", "hobbystamp"), env)).toThrow();
  });
  it("rejects non-local database host", () => {
    expect(() => assertSafeConnectedDatabase(rows("hobbystamp_test_user@%"), { ...env, TEST_DB_HOST: "production.example.com" })).toThrow();
  });
  it("rejects invalid policy flag", () => {
    expect(() => assertSafeConnectedDatabase(rows("hobbystamp_test_user@%"), { ...env, TEST_DB_ALLOW_DOCKER_ACCOUNT: "yes" })).toThrow();
  });
});
