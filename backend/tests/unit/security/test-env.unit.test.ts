import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseTestEnvironment } from "../../setup/test-env.setup";

function validEnvironment(): Record<string, string> {
  return {
    NODE_ENV: "test",
    TEST_DB_HOST: "127.0.0.1",
    TEST_DB_PORT: "3306",
    TEST_DB_DATABASE: "hobbystamp_test",
    TEST_DB_USERNAME: "hobbystamp_test_user",
    TEST_DB_PASSWORD: randomBytes(24).toString("hex"),
    TEST_AI_MODE: "mock",
    TEST_JWT_SECRET: randomBytes(48).toString("hex")
  };
}

describe("Test environment safety", () => {
  it("accepts a dedicated test environment", () => {
    const result = parseTestEnvironment(
      validEnvironment()
    );

    expect(result.NODE_ENV).toBe("test");
    expect(result.TEST_DB_DATABASE).toBe(
      "hobbystamp_test"
    );
    expect(Object.isFrozen(result)).toBe(true);
  });

  const invalidCases = [
    ["NODE_ENV", "production"],
    ["NODE_ENV", "development"],
    ["TEST_DB_HOST", "example.rds.amazonaws.com"],
    ["TEST_DB_HOST", "localhost"],
    ["TEST_DB_HOST", "192.168.1.10"],
    ["TEST_DB_PORT", "3307"],
    ["TEST_DB_DATABASE", "hobbystamp"],
    ["TEST_DB_DATABASE", "hobbystamp_restore_st065"],
    ["TEST_DB_DATABASE", "mysql"],
    ["TEST_DB_USERNAME", "root"],
    ["TEST_DB_USERNAME", "admin"],
    ["TEST_DB_PASSWORD", ""],
    ["TEST_DB_PASSWORD", "short"],
    ["TEST_DB_PASSWORD", "CHANGE_ME_PASSWORD"],
    ["TEST_AI_MODE", "real"],
    ["TEST_AI_MODE", "groq"],
    ["TEST_JWT_SECRET", "short"],
    ["TEST_JWT_SECRET", "a".repeat(96)]
  ] as const;

  it.each(invalidCases)(
    "rejects unsafe %s value %s",
    (field, value) => {
      expect(() =>
        parseTestEnvironment({
          ...validEnvironment(),
          [field]: value
        })
      ).toThrow(field);
    }
  );

  it.each(Object.keys(validEnvironment()))(
    "rejects missing %s",
    field => {
      const env = validEnvironment();
      delete env[field];

      expect(() =>
        parseTestEnvironment(env)
      ).toThrow(field);
    }
  );

  it("does not expose invalid secret values", () => {
    const secret = "PRIVATE_SENTINEL";

    try {
      parseTestEnvironment({
        ...validEnvironment(),
        TEST_JWT_SECRET: secret
      });

      throw new Error("Expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toContain(
        "TEST_JWT_SECRET"
      );
      expect(String(error)).not.toContain(secret);
    }
  });

  it("does not import unrelated production values", () => {
    const result = parseTestEnvironment({
      ...validEnvironment(),
      DB_HOST: "production.example.com",
      DB_DATABASE: "hobbystamp",
      GROQ_API_KEY: "PRIVATE_SENTINEL"
    });

    expect(result).not.toHaveProperty("DB_HOST");
    expect(result).not.toHaveProperty("DB_DATABASE");
    expect(result).not.toHaveProperty("GROQ_API_KEY");
  });

  it("does not mutate the supplied environment", () => {
    const env = validEnvironment();
    const snapshot = { ...env };

    parseTestEnvironment(env);

    expect(env).toEqual(snapshot);
  });
});
