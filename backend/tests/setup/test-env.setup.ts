import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { parse } from "dotenv";
import { z } from "zod";

export const testEnvironmentSchema = z.object({
  NODE_ENV: z.literal("test"),

  TEST_DB_HOST: z.literal("127.0.0.1"),

  TEST_DB_PORT: z.literal("3306"),

  TEST_DB_DATABASE: z.literal("hobbystamp_test"),

  TEST_DB_USERNAME: z.literal("hobbystamp_test_user"),

  TEST_DB_PASSWORD: z.string()
    .min(16)
    .refine(
      value =>
        value.trim() === value &&
        !/^(change.?me|password|placeholder)/i.test(value)
    ),

  TEST_AI_MODE: z.literal("mock"),

  TEST_JWT_SECRET: z.string()
    .regex(/^(?:[a-fA-F0-9]{2}){32,}$/)
    .refine(value => new Set(value.toLowerCase()).size >= 8)
});

export type TestEnvironment = Readonly<
  z.infer<typeof testEnvironmentSchema>
>;

export function parseTestEnvironment(
  env: Record<string, string | undefined>
): TestEnvironment {
  const result = testEnvironmentSchema.safeParse(env);

  if (!result.success) {
    const fields = [
      ...new Set(
        result.error.issues.map(
          issue => issue.path.join(".")
        )
      )
    ].sort();

    throw new Error(
      "Invalid test environment fields: " +
      fields.join(", ")
    );
  }

  return Object.freeze(result.data);
}


export function loadTestEnvironment(
  processEnvironment: Record<string, string | undefined> = process.env,
  workingDirectory = process.cwd()
): Record<string, string | undefined> {
  if (
    processEnvironment.NODE_ENV !== undefined &&
    processEnvironment.NODE_ENV !== "test"
  ) {
    throw new Error("Unsafe process environment");
  }

  const raw: Record<string, string | undefined> = {};

  if (processEnvironment.CI === "true") {
    for (const key of [
      "NODE_ENV",
      "TEST_DB_HOST",
      "TEST_DB_PORT",
      "TEST_DB_DATABASE",
      "TEST_DB_USERNAME",
      "TEST_DB_PASSWORD",
      "TEST_AI_MODE",
      "TEST_JWT_SECRET",
      "TEST_DB_SSL_CA_PATH",
    "TEST_DB_ALLOW_DOCKER_ACCOUNT"
    ]) {
      raw[key] = processEnvironment[key];
    }
  } else {
    const externalFile = processEnvironment.TEST_ENV_FILE;

    if (
      externalFile !== undefined &&
      (!externalFile.trim() || !isAbsolute(externalFile))
    ) {
      throw new Error("TEST_ENV_FILE must be an absolute path");
    }

    const testEnvironmentFile =
      externalFile ?? resolve(workingDirectory, ".env.test");

    Object.assign(
      raw,
      parse(readFileSync(testEnvironmentFile))
    );
  }

  parseTestEnvironment(raw);
  const dockerAccount = raw.TEST_DB_ALLOW_DOCKER_ACCOUNT;
  if (dockerAccount !== undefined &&
      dockerAccount !== "true" &&
      dockerAccount !== "false") {
    throw new Error("Invalid Docker account policy");
  }
  resolveTestDatabaseCaPath(raw, workingDirectory);

  const allowed: Record<string, string | undefined> = {};

  for (const key of [
    "NODE_ENV",
    "TEST_DB_HOST",
    "TEST_DB_PORT",
    "TEST_DB_DATABASE",
    "TEST_DB_USERNAME",
    "TEST_DB_PASSWORD",
    "TEST_AI_MODE",
    "TEST_JWT_SECRET",
    "TEST_DB_SSL_CA_PATH",
    "TEST_DB_ALLOW_DOCKER_ACCOUNT"
  ]) {
    allowed[key] = raw[key];
  }

  return Object.freeze(allowed);
}

export function resolveTestDatabaseCaPath(
  raw: Record<string, string | undefined>,
  workingDirectory = process.cwd()
): string {
  const configured = raw.TEST_DB_SSL_CA_PATH?.trim();

  if (!configured) {
    throw new Error("TEST_DB_SSL_CA_PATH is required");
  }

  return isAbsolute(configured)
    ? configured
    : resolve(workingDirectory, configured);
}

export function createTestDatabaseTls(
  raw: Record<string, string | undefined>
) {
  const ca = readFileSync(
    resolveTestDatabaseCaPath(raw)
  );

  if (ca.length === 0) {
    throw new Error("Test database CA file is empty");
  }

  return {
    ca,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2" as const
  };
}
