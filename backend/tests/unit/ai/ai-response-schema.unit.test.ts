import {
  describe,
  it,
  expect
} from "vitest";

import {
  validateAiSummaryResponse
} from "../../../src/services/ai-summary-validator";

import {
  validateAiAnalysisResponse
} from "../../../src/services/ai-analysis-validator";

import {
  AiProviderError
} from "../../../src/services/ai-provider.error";

import {
  AI_OUTPUT_LIMITS,
  AI_HOBBY_TYPES
} from "../../../src/config/ai-policy.config";

import type {
  AiProviderResponse
} from "../../../src/services/ai-provider.types";

function response(
  content: string
): AiProviderResponse {
  return {
    content,
    finishReason: "stop"
  };
}

function summary(content: string) {
  return validateAiSummaryResponse(
    response(content)
  );
}

function analysis(value: unknown) {
  return validateAiAnalysisResponse(
    response(JSON.stringify(value))
  );
}

function description(value: string) {
  return analysis({
    type: "Explorer",
    description: value
  });
}

function expectInvalid(
  execute: () => unknown
) {
  expect(execute)
    .toThrow(AiProviderError);

  expect(execute)
    .toThrow(
      expect.objectContaining({
        code: "AI_RESPONSE_FORMAT_INVALID"
      })
    );
}

const validTypes = [
  "Deep Digger",
  "Explorer",
  "Connector",
  "Achiever",
  "Healing"
] as const;

const invalidSchemas: unknown[] = [
  null,
  true,
  false,
  123,
  "Explorer",
  [],
  {},
  { type: "Explorer" },
  { description: "Description" },
  { type: null, description: "Description" },
  { type: 123, description: "Description" },
  { type: true, description: "Description" },
  { type: [], description: "Description" },
  { type: {}, description: "Description" },
  { type: "Unknown", description: "Description" },
  { type: "explorer", description: "Description" },
  { type: " Explorer ", description: "Description" },
  { type: "", description: "Description" },
  { type: "Explorer", description: null },
  { type: "Explorer", description: 123 },
  { type: "Explorer", description: true },
  { type: "Explorer", description: [] },
  { type: "Explorer", description: {} },
  { type: "Explorer", description: "" },
  { type: "Explorer", description: " \t\n " },
  {
    type: "Explorer",
    description: "Description",
    score: 100
  },
  {
    type: "Explorer",
    description: "Description",
    statistics: {}
  },
  {
    type: "Explorer",
    description: "Description",
    userId: 123
  }
];

const prohibitedText = [
  "<b>Bold</b>",
  "<script>test</script>",
  "<img src=x>",
  "<!-- comment -->",
  "<DIV>Text</DIV>",
  "\x60\x60\x60text\nText",
  "~~~text\nText",
  "Text\n  \x60\x60\x60",
  "Text\n\t~~~",
  "Text\u0000",
  "Text\u0001",
  "Text\u0008",
  "Text\u000B",
  "Text\u000C",
  "Text\u001F",
  "Text\u007F",
  "Text\u009F"
] as const;

describe("AI response schema and output limits", () => {
  it("preserves approved output limits", () => {
    expect(AI_OUTPUT_LIMITS)
      .toMatchObject({
        summaryMaxChars: 500,
        summaryMaxLines: 3,
        analysisDescriptionMaxChars: 500
      });
  });

  it("preserves exactly five approved hobby types", () => {
    expect([...AI_HOBBY_TYPES].sort())
      .toEqual([...validTypes].sort());
  });

  it("accepts a summary of 499 characters", () => {
    const value = "a".repeat(499);

    expect(summary(value))
      .toBe(value);
  });

  it("accepts a summary of exactly 500 characters", () => {
    const value = "a".repeat(500);

    expect(summary(value))
      .toBe(value);
  });

  it("rejects a summary of 501 characters", () => {
    expectInvalid(
      () => summary("a".repeat(501))
    );
  });

  it("rejects extremely oversized summaries", () => {
    expectInvalid(
      () => summary("a".repeat(100000))
    );
  });

  it("accepts exactly 500 Korean summary characters", () => {
    const value =
      "\uAC00".repeat(500);

    expect(summary(value))
      .toBe(value);
  });

  it("rejects 501 Korean summary characters", () => {
    expectInvalid(
      () => summary(
        "\uAC00".repeat(501)
      )
    );
  });

  it("accepts 500 supplementary Unicode characters", () => {
    const value =
      "\u{1F680}".repeat(500);

    expect(summary(value))
      .toBe(value);
  });

  it("rejects 501 supplementary Unicode characters", () => {
    expectInvalid(
      () => summary(
        "\u{1F680}".repeat(501)
      )
    );
  });

  it("applies summary length limits after trimming", () => {
    const value =
      "a".repeat(500);

    expect(summary(
      "  " + value + "  "
    )).toBe(value);
  });

  it("accepts a one-line summary", () => {
    expect(summary("First"))
      .toBe("First");
  });

  it("accepts a two-line summary", () => {
    expect(summary("First\nSecond"))
      .toBe("First\nSecond");
  });

  it("accepts exactly three summary lines", () => {
    const value =
      "First\nSecond\nThird";

    expect(summary(value))
      .toBe(value);
  });

  it("rejects four summary lines", () => {
    expectInvalid(
      () => summary("A\nB\nC\nD")
    );
  });

  it("counts CRLF as one line separator", () => {
    expect(summary(
      "A\r\nB\r\nC"
    )).toBe("A\nB\nC");
  });

  it("rejects four CRLF-separated lines", () => {
    expectInvalid(
      () => summary(
        "A\r\nB\r\nC\r\nD"
      )
    );
  });

  it("counts Unicode line separators", () => {
    expectInvalid(
      () => summary(
        "A\u2028B\u2028C\u2028D"
      )
    );
  });

  it("counts Unicode paragraph separators", () => {
    expectInvalid(
      () => summary(
        "A\u2029B\u2029C\u2029D"
      )
    );
  });

  it("counts internal blank lines", () => {
    expectInvalid(
      () => summary("A\n\nB\nC")
    );
  });

  it("enforces length and line limits together", () => {
    const value = [
      "a".repeat(166),
      "b".repeat(166),
      "c".repeat(166)
    ].join("\n");

    expect(value.length)
      .toBe(500);

    expect(summary(value))
      .toBe(value);

    expectInvalid(
      () => summary(value + "d")
    );
  });

  it.each(validTypes)(
    "accepts approved hobby type: %s",
    type => {
      expect(analysis({
        type,
        description: "Valid description."
      })).toEqual({
        type,
        description: "Valid description."
      });
    }
  );

  it.each(
    invalidSchemas.map(
      (value, index) => ({
        index,
        value
      })
    )
  )(
    "rejects invalid analysis schema $index",
    ({ value }) => {
      expectInvalid(
        () => analysis(value)
      );
    }
  );

  it("returns only the approved analysis fields", () => {
    expect(Object.keys(
      description("Valid description")
    ).sort()).toEqual([
      "description",
      "type"
    ]);
  });

  it("returns immutable analysis results", () => {
    expect(Object.isFrozen(
      description("Valid description")
    )).toBe(true);
  });

  it("rejects an explicitly supplied prototype field", () => {
    const raw =
      '{"type":"Explorer","description":"Text","__proto__":{"polluted":true}}';

    expectInvalid(
      () => validateAiAnalysisResponse(
        response(raw)
      )
    );
  });

  it("accepts a description of 499 characters", () => {
    const value =
      "a".repeat(499);

    expect(description(value).description)
      .toBe(value);
  });

  it("accepts exactly 500 description characters", () => {
    const value =
      "a".repeat(500);

    expect(description(value).description)
      .toBe(value);
  });

  it("rejects a description of 501 characters", () => {
    expectInvalid(
      () => description("a".repeat(501))
    );
  });

  it("rejects extremely oversized descriptions", () => {
    expectInvalid(
      () => description("a".repeat(100000))
    );
  });

  it("accepts 500 Korean description characters", () => {
    const value =
      "\uAC00".repeat(500);

    expect(description(value).description)
      .toBe(value);
  });

  it("rejects 501 Korean description characters", () => {
    expectInvalid(
      () => description(
        "\uAC00".repeat(501)
      )
    );
  });

  it("accepts 500 supplementary Unicode description characters", () => {
    const value =
      "\u{1F680}".repeat(500);

    expect(description(value).description)
      .toBe(value);
  });

  it("rejects 501 supplementary Unicode description characters", () => {
    expectInvalid(
      () => description(
        "\u{1F680}".repeat(501)
      )
    );
  });

  it("applies description length limits after trimming", () => {
    const value =
      "a".repeat(500);

    expect(description(
      "  " + value + "  "
    ).description).toBe(value);
  });

  it.each(prohibitedText)(
    "rejects prohibited summary content: %j",
    value => {
      expectInvalid(
        () => summary(value)
      );
    }
  );

  it.each(prohibitedText)(
    "rejects prohibited description content: %j",
    value => {
      expectInvalid(
        () => description(value)
      );
    }
  );

  it("preserves ordinary mathematical comparison text", () => {
    const value =
      "2 < 3 and 5 > 4";

    expect(summary(value))
      .toBe(value);

    expect(description(value).description)
      .toBe(value);
  });

  it("preserves ordinary internal tabs", () => {
    const value =
      "First\tSecond";

    expect(summary(value))
      .toBe(value);

    expect(description(value).description)
      .toBe(value);
  });

  it("recovers after schema and length rejection", () => {
    expectInvalid(
      () => analysis({
        type: "Invalid",
        description: "Text"
      })
    );

    expectInvalid(
      () => summary("a".repeat(501))
    );

    expect(summary("Valid summary"))
      .toBe("Valid summary");

    expect(description("Valid description"))
      .toEqual({
        type: "Explorer",
        description: "Valid description"
      });
  });
});
