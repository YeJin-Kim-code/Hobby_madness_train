import {
  describe,
  it,
  expect
} from "vitest";

import {
  buildAiSummaryInput
} from "../../../src/services/ai-summary-input";

import {
  buildAiAnalysisInput,
  type AiAnalysisRecordSource
} from "../../../src/services/ai-analysis-input";

import {
  AI_INPUT_LIMITS
} from "../../../src/config/ai-policy.config";

import {
  countAiCharacters
} from "../../../src/utils/ai-text.util";

function record(
  overrides: Partial<AiAnalysisRecordSource> = {}
): AiAnalysisRecordSource {
  return {
    hobby: {
      name: "Reading"
    },
    title: "Daily activity",
    content: "Completed hobby activity",
    goalAchieved: false,
    ...overrides
  };
}

function singleRecord(
  overrides: Partial<AiAnalysisRecordSource> = {}
) {
  const result = buildAiAnalysisInput([
    record(overrides)
  ]);

  expect(result.sampledRecordCount)
    .toBe(1);

  const item = result.records[0];

  if (!item) {
    throw new Error(
      "Expected one analysis record"
    );
  }

  return item;
}

describe("AI input validation and preparation", () => {
  it("preserves the approved input limits", () => {
    expect(AI_INPUT_LIMITS)
      .toMatchObject({
        postTitleMaxChars: 200,
        postContentMaxChars: 5000,
        hobbyNameMaxChars: 50,
        hobbyRecordTitleMaxChars: 200,
        hobbyRecordContentMaxChars: 500,
        hobbyRecordMaxCount: 50,
        totalUserInputMaxChars: 20000
      });
  });

  it("preserves ordinary summary input", () => {
    expect(buildAiSummaryInput({
      title: "Reading hobby",
      content: "Finished a book today"
    })).toEqual({
      title: "Reading hobby",
      content: "Finished a book today"
    });
  });

  it("trims surrounding summary whitespace", () => {
    expect(buildAiSummaryInput({
      title: "  Reading hobby  ",
      content: "  Finished a book  "
    })).toEqual({
      title: "Reading hobby",
      content: "Finished a book"
    });
  });

  it("preserves empty summary fields for downstream validation", () => {
    expect(buildAiSummaryInput({
      title: "",
      content: ""
    })).toEqual({
      title: "",
      content: ""
    });
  });

  it("normalizes whitespace-only summary fields", () => {
    expect(buildAiSummaryInput({
      title: "   ",
      content: "\t\n  "
    })).toEqual({
      title: "",
      content: ""
    });
  });

  it("preserves a title at the exact limit", () => {
    const title = "a".repeat(200);

    expect(buildAiSummaryInput({
      title,
      content: "Body"
    }).title).toBe(title);
  });

  it("truncates a title one character above the limit", () => {
    expect(buildAiSummaryInput({
      title: "a".repeat(201),
      content: "Body"
    }).title).toBe("a".repeat(200));
  });

  it("preserves content at the exact limit", () => {
    const content = "b".repeat(5000);

    expect(buildAiSummaryInput({
      title: "Title",
      content
    }).content).toBe(content);
  });

  it("truncates content one character above the limit", () => {
    expect(buildAiSummaryInput({
      title: "Title",
      content: "b".repeat(5001)
    }).content).toBe("b".repeat(5000));
  });

  it("bounds extremely long summary fields independently", () => {
    const result = buildAiSummaryInput({
      title: "a".repeat(100000),
      content: "b".repeat(100000)
    });

    expect(result.title)
      .toBe("a".repeat(200));

    expect(result.content)
      .toBe("b".repeat(5000));
  });

  it("counts Korean characters correctly", () => {
    const character = "\uAC00";

    const result = buildAiSummaryInput({
      title: character.repeat(201),
      content: character.repeat(5001)
    });

    expect(result.title)
      .toBe(character.repeat(200));

    expect(result.content)
      .toBe(character.repeat(5000));
  });

  it("counts supplementary Unicode characters without splitting surrogate pairs", () => {
    const emoji = "\u{1F680}";

    const result = buildAiSummaryInput({
      title: emoji.repeat(201),
      content: emoji.repeat(5001)
    });

    expect(result.title)
      .toBe(emoji.repeat(200));

    expect(result.content)
      .toBe(emoji.repeat(5000));

    expect(Array.from(result.title))
      .toHaveLength(200);

    expect(Array.from(result.content))
      .toHaveLength(5000);
  });

  it("does not mutate the original summary source", () => {
    const source = Object.freeze({
      title: "  " + "a".repeat(201),
      content: "b".repeat(5001)
    });

    const before = { ...source };

    buildAiSummaryInput(source);

    expect(source).toEqual(before);
  });

  it("extracts only allowed summary fields", () => {
    const source = {
      title: "Title",
      content: "Body",
      id: 123,
      internalSecret: "DO_NOT_SEND"
    };

    const result = buildAiSummaryInput(
      source
    );

    expect(result).toEqual({
      title: "Title",
      content: "Body"
    });

    expect(JSON.stringify(result))
      .not.toContain("DO_NOT_SEND");
  });

  it("returns immutable prepared summary data", () => {
    expect(Object.isFrozen(
      buildAiSummaryInput({
        title: "Title",
        content: "Body"
      })
    )).toBe(true);
  });

  it("returns an empty analysis input for no records", () => {
    expect(buildAiAnalysisInput([]))
      .toEqual({
        records: [],
        sampledRecordCount: 0,
        serializedRecords: "[]"
      });
  });

  it("extracts the expected analysis record fields", () => {
    expect(singleRecord()).toEqual({
      hobbyName: "Reading",
      title: "Daily activity",
      content: "Completed hobby activity",
      goalAchieved: false
    });
  });

  it("preserves achieved and unachieved goal flags", () => {
    const result = buildAiAnalysisInput([
      record({ goalAchieved: true }),
      record({ goalAchieved: false })
    ]);

    expect(result.records.map(
      item => item.goalAchieved
    )).toEqual([true, false]);
  });

  it("preserves hobby names at the exact limit", () => {
    expect(singleRecord({
      hobby: {
        name: "h".repeat(50)
      }
    }).hobbyName).toBe("h".repeat(50));
  });

  it("truncates oversized hobby names", () => {
    expect(singleRecord({
      hobby: {
        name: "h".repeat(51)
      }
    }).hobbyName).toBe("h".repeat(50));
  });

  it("preserves record titles at the exact limit", () => {
    expect(singleRecord({
      title: "t".repeat(200)
    }).title).toBe("t".repeat(200));
  });

  it("truncates oversized record titles", () => {
    expect(singleRecord({
      title: "t".repeat(201)
    }).title).toBe("t".repeat(200));
  });

  it("preserves record content at the exact limit", () => {
    expect(singleRecord({
      content: "c".repeat(500)
    }).content).toBe("c".repeat(500));
  });

  it("truncates oversized record content", () => {
    expect(singleRecord({
      content: "c".repeat(501)
    }).content).toBe("c".repeat(500));
  });

  it("bounds every oversized record field independently", () => {
    const result = singleRecord({
      hobby: {
        name: "h".repeat(10000)
      },
      title: "t".repeat(10000),
      content: "c".repeat(10000)
    });

    expect(result.hobbyName)
      .toBe("h".repeat(50));

    expect(result.title)
      .toBe("t".repeat(200));

    expect(result.content)
      .toBe("c".repeat(500));
  });

  it("preserves the supplied newest-first record order", () => {
    const sources = [
      record({ title: "Newest" }),
      record({ title: "Middle" }),
      record({ title: "Oldest" })
    ];

    expect(buildAiAnalysisInput(
      sources
    ).records.map(item => item.title))
      .toEqual([
        "Newest",
        "Middle",
        "Oldest"
      ]);
  });

  it("accepts exactly fifty short records", () => {
    const sources = Array.from(
      { length: 50 },
      (_, i) => record({
        title: "Record " + i
      })
    );

    const result = buildAiAnalysisInput(
      sources
    );

    expect(result.sampledRecordCount)
      .toBe(50);

    expect(result.records)
      .toHaveLength(50);
  });

  it("limits analysis to the first fifty records", () => {
    const sources = Array.from(
      { length: 100 },
      (_, i) => record({
        title: "Record " + i
      })
    );

    const result = buildAiAnalysisInput(
      sources
    );

    expect(result.sampledRecordCount)
      .toBe(50);

    expect(result.records.map(
      item => item.title
    )).toEqual(
      sources.slice(0, 50).map(
        item => item.title
      )
    );
  });

  it("enforces the total serialized input budget", () => {
    const sources = Array.from(
      { length: 50 },
      () => record({
        hobby: {
          name: "h".repeat(50)
        },
        title: "t".repeat(200),
        content: "c".repeat(500)
      })
    );

    const result = buildAiAnalysisInput(
      sources
    );

    expect(result.sampledRecordCount)
      .toBeGreaterThan(0);

    expect(result.sampledRecordCount)
      .toBeLessThan(50);

    expect(countAiCharacters(
      result.serializedRecords
    )).toBeLessThanOrEqual(20000);

    const next = singleRecord();

    const nextFull = {
      ...next,
      hobbyName: "h".repeat(50),
      title: "t".repeat(200),
      content: "c".repeat(500)
    };

    expect(countAiCharacters(
      JSON.stringify([
        ...result.records,
        nextFull
      ])
    )).toBeGreaterThan(20000);
  });

  it("includes JSON escaping overhead in the input budget", () => {
    const sources = Array.from(
      { length: 50 },
      () => record({
        content: '"'.repeat(500)
      })
    );

    const result = buildAiAnalysisInput(
      sources
    );

    expect(result.sampledRecordCount)
      .toBeGreaterThan(0);

    expect(result.sampledRecordCount)
      .toBeLessThan(50);

    expect(countAiCharacters(
      result.serializedRecords
    )).toBeLessThanOrEqual(20000);

    expect(JSON.parse(
      result.serializedRecords
    )).toEqual(result.records);
  });

  it("keeps the sampled count consistent with serialized records", () => {
    const result = buildAiAnalysisInput([
      record(),
      record({ goalAchieved: true }),
      record({ title: "Third" })
    ]);

    expect(result.sampledRecordCount)
      .toBe(result.records.length);

    expect(JSON.parse(
      result.serializedRecords
    )).toEqual(result.records);
  });

  it("excludes unrelated record and hobby fields", () => {
    const source = {
      ...record(),
      id: 123,
      userId: 456,
      internalSecret: "DO_NOT_SEND",
      hobby: {
        name: "Reading",
        privateField: "HIDDEN_VALUE"
      }
    };

    const result = buildAiAnalysisInput([
      source
    ]);

    expect(result.records[0]).toEqual({
      hobbyName: "Reading",
      title: "Daily activity",
      content: "Completed hobby activity",
      goalAchieved: false
    });

    expect(result.serializedRecords)
      .not.toContain("DO_NOT_SEND");

    expect(result.serializedRecords)
      .not.toContain("HIDDEN_VALUE");
  });

  it("does not mutate original analysis sources", () => {
    const source = Object.freeze({
      hobby: Object.freeze({
        name: "h".repeat(51)
      }),
      title: "t".repeat(201),
      content: "c".repeat(501),
      goalAchieved: true
    });

    const sources = Object.freeze([
      source
    ]);

    const before = JSON.stringify(
      sources
    );

    buildAiAnalysisInput(sources);

    expect(JSON.stringify(sources))
      .toBe(before);
  });

  it("returns immutable analysis data and records", () => {
    const result = buildAiAnalysisInput([
      record()
    ]);

    expect(Object.isFrozen(result))
      .toBe(true);

    expect(Object.isFrozen(
      result.records
    )).toBe(true);

    expect(Object.isFrozen(
      result.records[0]
    )).toBe(true);
  });

  it("preserves Unicode boundaries in every analysis field", () => {
    const emoji = "\u{1F680}";

    const result = singleRecord({
      hobby: {
        name: emoji.repeat(51)
      },
      title: emoji.repeat(201),
      content: emoji.repeat(501)
    });

    expect(result.hobbyName)
      .toBe(emoji.repeat(50));

    expect(result.title)
      .toBe(emoji.repeat(200));

    expect(result.content)
      .toBe(emoji.repeat(500));
  });

  it("produces deterministic results for identical inputs", () => {
    const sources = [
      record({
        title: "  " + "t".repeat(201)
      }),
      record({
        goalAchieved: true
      })
    ];

    expect(buildAiAnalysisInput(sources))
      .toEqual(
        buildAiAnalysisInput(sources)
      );
  });
});
