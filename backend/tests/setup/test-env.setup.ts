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
