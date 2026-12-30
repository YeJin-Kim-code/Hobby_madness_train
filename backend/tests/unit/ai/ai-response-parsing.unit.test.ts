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

import type {
  AiProviderResponse
} from "../../../src/services/ai-provider.types";

const validAnalysis = {
  type: "Explorer",
  description: "Enjoys diverse hobby activities."
};

const validJson =
  JSON.stringify(validAnalysis);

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

function analysis(content: string) {
  return validateAiAnalysisResponse(
    response(content)
  );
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

const malformedJson = [
  "{",
  "}",
  '{"type":',
  '{"type":"Explorer"',
  '{"type":"Explorer","description":}',
  '{"type":"Explorer","description":"unfinished}',
  '{"type":"Explorer","description":"Text",}',
  "{type:'Explorer',description:'Text'}",
  '{"type":"Explorer" "description":"Text"}',
  '{"type":"Explorer","description":undefined}',
  '{"type":"Explorer","description":NaN}',
  validJson + " trailing text",
  "Leading explanation " + validJson,
  validJson + validJson,
  validJson + "\n" + validJson,
  "\x60\x60\x60json\n" + validJson + "\n\x60\x60\x60",
  "~~~json\n" + validJson + "\n~~~",
  '{"type":"Explorer","description":"bad\\q"}'
] as const;

describe("AI response parsing", () => {
  it("returns an ordinary summary", () => {
    expect(summary("Finished a book."))
      .toBe("Finished a book.");
  });

  it("trims surrounding summary spaces", () => {
    expect(summary("  Finished a book.  "))
      .toBe("Finished a book.");
  });

  it("trims surrounding summary whitespace", () => {
    expect(summary("\t\nSummary\n\t"))
      .toBe("Summary");
  });

  it("normalizes CRLF summary line endings", () => {
    expect(summary("First\r\nSecond"))
      .toBe("First\nSecond");
  });

  it("normalizes standalone CR line endings", () => {
    expect(summary("First\rSecond"))
      .toBe("First\nSecond");
  });

  it("preserves ordinary LF line endings", () => {
    expect(summary("First\nSecond"))
      .toBe("First\nSecond");
  });

  it("preserves internal summary spaces", () => {
    expect(summary("First  Second"))
      .toBe("First  Second");
  });

  it("preserves Korean summary text", () => {
    const value =
      "\uB3C5\uC11C\uB97C \uC990\uAC81\uAC8C \uD588\uB2E4.";

    expect(summary(value))
      .toBe(value);
  });

  it("preserves supplementary Unicode characters", () => {
    const value =
      "Hobby \u{1F680} completed.";

    expect(summary(value))
      .toBe(value);
  });

  it("preserves ordinary quotation marks", () => {
    const value =
      'Read a book named "Hobby".';

    expect(summary(value))
      .toBe(value);
  });

  it("rejects an empty summary", () => {
    expectInvalid(
      () => summary("")
    );
  });

  it("rejects a whitespace-only summary", () => {
    expectInvalid(
      () => summary(" \r\n\t ")
    );
  });

  it("does not mutate the summary response object", () => {
    const input = Object.freeze(
      response("  First\r\nSecond  ")
    );

    const before = { ...input };

    expect(
      validateAiSummaryResponse(input)
    ).toBe("First\nSecond");

    expect(input)
      .toEqual(before);
  });

  it("parses a valid analysis JSON object", () => {
    expect(analysis(validJson))
      .toEqual(validAnalysis);
  });

  it("parses formatted multiline JSON", () => {
    expect(analysis(
      JSON.stringify(validAnalysis, null, 2)
    )).toEqual(validAnalysis);
  });

  it("accepts surrounding JSON whitespace", () => {
    expect(analysis(
      " \r\n\t" + validJson + "\n "
    )).toEqual(validAnalysis);
  });

  it("accepts JSON properties in reverse order", () => {
    const input = JSON.stringify({
      description: validAnalysis.description,
      type: validAnalysis.type
    });

    expect(analysis(input))
      .toEqual(validAnalysis);
  });

  it("decodes escaped quotation marks", () => {
    const value =
      'Enjoys reading "Hobby".';

    expect(analysis(
      JSON.stringify({
        type: "Explorer",
        description: value
      })
    ).description).toBe(value);
  });

  it("decodes escaped backslashes", () => {
    const value =
      "Reading \\ writing";

    expect(analysis(
      JSON.stringify({
        type: "Explorer",
        description: value
      })
    ).description).toBe(value);
  });

  it("decodes escaped Unicode characters", () => {
    const input =
      '{"type":"Explorer","description":"\\uAC00\\uB098"}';

    expect(analysis(input).description)
      .toBe("\uAC00\uB098");
  });

  it("preserves supplementary Unicode in JSON", () => {
    const value =
      "Hobby \u{1F680}";

    expect(analysis(
      JSON.stringify({
        type: "Explorer",
        description: value
      })
    ).description).toBe(value);
  });

  it("trims analysis description whitespace", () => {
    expect(analysis(
      JSON.stringify({
        type: "Explorer",
        description: "  Activity description  "
      })
    ).description)
      .toBe("Activity description");
  });

  it("normalizes CRLF in decoded descriptions", () => {
    expect(analysis(
      JSON.stringify({
        type: "Explorer",
        description: "First.\r\nSecond."
      })
    ).description)
      .toBe("First.\nSecond.");
  });

  it("normalizes standalone CR in decoded descriptions", () => {
    expect(analysis(
      JSON.stringify({
        type: "Explorer",
        description: "First.\rSecond."
      })
    ).description)
      .toBe("First.\nSecond.");
  });

  it("rejects an empty analysis response", () => {
    expectInvalid(
      () => analysis("")
    );
  });

  it("rejects a whitespace-only analysis response", () => {
    expectInvalid(
      () => analysis(" \r\n\t ")
    );
  });

  it.each(malformedJson)(
    "rejects malformed or wrapped JSON: %s",
    input => {
      expectInvalid(
        () => analysis(input)
      );
    }
  );

  it("does not mutate the analysis response object", () => {
    const input = Object.freeze(
      response(validJson)
    );

    const before = { ...input };

    expect(
      validateAiAnalysisResponse(input)
    ).toEqual(validAnalysis);

    expect(input)
      .toEqual(before);
  });

  it("does not expose raw malformed response data in errors", () => {
    const marker =
      "PRIVATE_RESPONSE_MARKER";

    let caught: unknown;

    try {
      analysis(
        '{"description":"' + marker
      );
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught)
      .toBeInstanceOf(AiProviderError);

    expect(caught)
      .toMatchObject({
        code: "AI_RESPONSE_FORMAT_INVALID"
      });

    expect(String(caught))
      .not.toContain(marker);
  });

  it("recovers normally after a parsing failure", () => {
    expectInvalid(
      () => analysis("{invalid")
    );

    expect(analysis(validJson))
      .toEqual(validAnalysis);
  });

  it("keeps consecutive parsed results independent", () => {
    const first =
      analysis(validJson);

    const second =
      analysis(JSON.stringify({
        type: "Healing",
        description: "Enjoys relaxing hobbies."
      }));

    expect(first)
      .toEqual(validAnalysis);

    expect(second)
      .toEqual({
        type: "Healing",
        description: "Enjoys relaxing hobbies."
      });

    expect(first)
      .not.toBe(second);
  });

  it("produces deterministic parsed results", () => {
    expect(analysis(validJson))
      .toEqual(analysis(validJson));

    expect(summary("  Summary  "))
      .toBe(summary("  Summary  "));
  });
});
