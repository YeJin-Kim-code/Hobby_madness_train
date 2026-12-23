import { describe, expect, it } from "vitest";

// Intentional failure for the isolated Day 7 CI safety test.
// Never merge this file into main or develop.
describe("Day 7 controlled CI failure", () => {
  it("DAY7_CONTROLLED_CI_FAILURE", () => {
    expect(true).toBe(false);
  });
});
