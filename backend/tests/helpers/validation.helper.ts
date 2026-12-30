import { expect } from "vitest";

import type { ZodType } from "zod";

export function expectValidInput(
  schema: ZodType,
  input: unknown
): unknown {
  const result = schema.safeParse(input);

  expect(result.success).toBe(true);

  if (!result.success) {
    throw new Error(
      "Expected validation success"
    );
  }

  return result.data;
}

export function expectInvalidInput(
  schema: ZodType,
  input: unknown,
  expectedPath?: string
) {
  const result = schema.safeParse(input);

  expect(result.success).toBe(false);

  if (result.success) {
    throw new Error(
      "Expected validation failure"
    );
  }

  const issues = result.error.issues.map(
    issue => ({
      code: issue.code,
      path: issue.path.map(String).join(".")
    })
  );

  expect(issues.length)
    .toBeGreaterThan(0);

  if (expectedPath !== undefined) {
    expect(
      issues.some(
        issue => issue.path === expectedPath
      )
    ).toBe(true);
  }

  return issues;
}

export function omitInputField<
  T extends Record<string, unknown>
>(
  input: T,
  field: keyof T
): Partial<T> {
  const result: Partial<T> = {
    ...input
  };

  delete result[field];

  return result;
}
