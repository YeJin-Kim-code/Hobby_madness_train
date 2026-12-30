import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach
} from "vitest";

import {
  GroqProvider
} from "../../../src/services/groq.provider";

import {
  loadAiConfig
} from "../../../src/config/ai.config";

import type {
  getAiClient
} from "../../../src/config/ai-client";

import type {
  AiProviderRequest
} from "../../../src/services/ai-provider.types";

import {
  validateAiSummaryResponse
} from "../../../src/services/ai-summary-validator";

import {
  validateAiAnalysisResponse
} from "../../../src/services/ai-analysis-validator";

import {
  AiProviderError
} from "../../../src/services/ai-provider.error";

type AvailableClient = Extract<
  ReturnType<typeof getAiClient>,
  { available: true }
>;

const summaryRequest: AiProviderRequest = {
  operation: "POST_SUMMARY",
  systemPrompt: "Summarize source data",
  userPrompt: "Test source",
  responseFormat: "text"
};

const analysisRequest: AiProviderRequest = {
  operation: "HOBBY_ANALYSIS",
  systemPrompt: "Analyze source data",
  userPrompt: "Test records",
  responseFormat: "json"
};

const validAnalysis = {
  type: "Explorer",
  description: "Enjoys diverse activities."
};

const validJson =
  JSON.stringify(validAnalysis);

function completion(
  content: unknown,
  finishReason: unknown = "stop"
) {
  return {
    choices: [
      {
        finish_reason: finishReason,
        message: {
          content
        }
      }
    ]
  };
}

function createProvider(
  sdkResponse: unknown
) {
  const result = loadAiConfig({
    AI_ENABLED: "true",
    GROQ_API_KEY: "gsk_fake_provider_response_test",
    GROQ_MODEL: "openai/gpt-oss-20b"
  });

  if (!result.available) {
    throw new Error(
      "Mock configuration unavailable"
    );
  }

  const create = vi.fn()
    .mockResolvedValue(sdkResponse);

  const settings = {
    available: true,
    config: result.config,
    client: {
      chat: {
        completions: {
          create
        }
      }
    }
  } as unknown as AvailableClient;

  return {
    provider: new GroqProvider(
      () => settings
    ),
    create
  };
}

async function executeSummary(
  sdkResponse: unknown
) {
  const { provider, create } =
    createProvider(sdkResponse);

  try {
    return validateAiSummaryResponse(
      await provider.generate(
        summaryRequest
      )
    );
  } finally {
    expect(create)
      .toHaveBeenCalledTimes(1);
  }
}

async function executeAnalysis(
  sdkResponse: unknown
) {
  const { provider, create } =
    createProvider(sdkResponse);

  try {
    return validateAiAnalysisResponse(
      await provider.generate(
        analysisRequest
      )
    );
  } finally {
    expect(create)
      .toHaveBeenCalledTimes(1);
  }
}

async function expectInvalid(
  execution: Promise<unknown>
) {
  const result = await execution.then(
    value => ({
      accepted: true as const,
      value
    }),
    (error: unknown) => ({
      accepted: false as const,
      error
    })
  );

  expect(result.accepted)
    .toBe(false);

  if (result.accepted) {
    throw new Error(
      "Invalid response was accepted"
    );
  }

  expect(result.error)
    .toBeInstanceOf(AiProviderError);

  expect(result.error)
    .toMatchObject({
      code: "AI_RESPONSE_FORMAT_INVALID"
    });
}

const invalidCompletions = [
  {
    name: "empty choices",
    value: { choices: [] }
  },
  {
    name: "null choice",
    value: { choices: [null] }
  },
  {
    name: "missing message",
    value: {
      choices: [
        { finish_reason: "stop" }
      ]
    }
  },
  {
    name: "null message",
    value: {
      choices: [
        {
          finish_reason: "stop",
          message: null
        }
      ]
    }
  },
  {
    name: "missing content",
    value: {
      choices: [
        {
          finish_reason: "stop",
          message: {}
        }
      ]
    }
  },
  {
    name: "null content",
    value: completion(null)
  },
  {
    name: "undefined content",
    value: completion(undefined)
  },
  {
    name: "empty content",
    value: completion("")
  },
  {
    name: "whitespace content",
    value: completion(" \t\r\n ")
  },
  {
    name: "numeric content",
    value: completion(123)
  },
  {
    name: "boolean content",
    value: completion(true)
  },
  {
    name: "object content",
    value: completion({
      text: "Unexpected object"
    })
  },
  {
    name: "array content",
    value: completion([
      "Unexpected array"
    ])
  }
];

const invalidFinishReasons = [
  "length",
  "tool_calls",
  "function_call",
  "content_filter",
  "unknown",
  "",
  null,
  123
];

const invalidAnalysisContents = [
  "Not JSON",
  "{",
  "null",
  "[]",
  "{}",
  '{"type":"Unknown","description":"Text"}',
  '{"type":"Explorer"}',
  validJson + " trailing content"
];

describe("Invalid AI provider response handling", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(
          "External network access forbidden"
        );
      })
    );
  });

  afterEach(() => {
    try {
      expect(globalThis.fetch)
        .not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(invalidCompletions)(
    "rejects invalid summary completion: $name",
    async ({ value }) => {
      await expectInvalid(
        executeSummary(value)
      );
    }
  );

  it.each(invalidCompletions)(
    "rejects invalid analysis completion: $name",
    async ({ value }) => {
      await expectInvalid(
        executeAnalysis(value)
      );
    }
  );

  it.each(invalidFinishReasons)(
    "rejects summary finish reason: %j",
    async reason => {
      await expectInvalid(
        executeSummary(
          completion(
            "Apparently valid summary",
            reason
          )
        )
      );
    }
  );

  it.each(invalidFinishReasons)(
    "rejects analysis finish reason: %j",
    async reason => {
      await expectInvalid(
        executeAnalysis(
          completion(validJson, reason)
        )
      );
    }
  );

  it.each(invalidAnalysisContents)(
    "rejects invalid analysis content: %j",
    async value => {
      await expectInvalid(
        executeAnalysis(
          completion(value)
        )
      );
    }
  );

  it("normalizes an empty choices array safely", async () => {
    const { provider } =
      createProvider({
        choices: []
      });

    expect(
      await provider.generate(
        summaryRequest
      )
    ).toEqual({
      content: "",
      finishReason: "other"
    });
  });

  it("normalizes null content to an empty string", async () => {
    const { provider } =
      createProvider(
        completion(null)
      );

    expect(
      await provider.generate(
        summaryRequest
      )
    ).toEqual({
      content: "",
      finishReason: "stop"
    });
  });

  it("preserves the length finish reason", async () => {
    const { provider } =
      createProvider(
        completion("Partial output", "length")
      );

    expect(
      await provider.generate(
        summaryRequest
      )
    ).toEqual({
      content: "Partial output",
      finishReason: "length"
    });
  });

  it("normalizes unsupported finish reasons", async () => {
    const { provider } =
      createProvider(
        completion(
          "Unexpected output",
          "tool_calls"
        )
      );

    expect(
      await provider.generate(
        summaryRequest
      )
    ).toEqual({
      content: "Unexpected output",
      finishReason: "other"
    });
  });

  it("does not accept a valid second choice after an invalid first choice", async () => {
    await expectInvalid(
      executeSummary({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: null
            }
          },
          {
            finish_reason: "stop",
            message: {
              content: "Valid second choice"
            }
          }
        ]
      })
    );
  });

  it("rejects a completion with missing choices", async () => {
    const { provider, create } =
      createProvider({});

    await expect(
      provider.generate(summaryRequest)
    ).rejects.toBeInstanceOf(
      AiProviderError
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects a null completion", async () => {
    const { provider, create } =
      createProvider(null);

    await expect(
      provider.generate(summaryRequest)
    ).rejects.toBeInstanceOf(
      AiProviderError
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects a completion with null choices", async () => {
    const { provider, create } =
      createProvider({
        choices: null
      });

    await expect(
      provider.generate(summaryRequest)
    ).rejects.toBeInstanceOf(
      AiProviderError
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("accepts valid summary content without optional usage", async () => {
    expect(
      await executeSummary(
        completion("Valid summary")
      )
    ).toBe("Valid summary");
  });

  it("accepts valid analysis content without optional usage", async () => {
    expect(
      await executeAnalysis(
        completion(validJson)
      )
    ).toEqual(validAnalysis);
  });

  it("recovers after an invalid summary response", async () => {
    const { provider, create } =
      createProvider(
        completion(null)
      );

    create
      .mockResolvedValueOnce(
        completion(null)
      )
      .mockResolvedValueOnce(
        completion("Recovered summary")
      );

    await expectInvalid(
      provider.generate(summaryRequest)
        .then(validateAiSummaryResponse)
    );

    expect(
      validateAiSummaryResponse(
        await provider.generate(
          summaryRequest
        )
      )
    ).toBe("Recovered summary");

    expect(create)
      .toHaveBeenCalledTimes(2);
  });

  it("recovers after an invalid analysis response", async () => {
    const { provider, create } =
      createProvider(
        completion("{")
      );

    create
      .mockResolvedValueOnce(
        completion("{")
      )
      .mockResolvedValueOnce(
        completion(validJson)
      );

    await expectInvalid(
      provider.generate(analysisRequest)
        .then(validateAiAnalysisResponse)
    );

    expect(
      validateAiAnalysisResponse(
        await provider.generate(
          analysisRequest
        )
      )
    ).toEqual(validAnalysis);

    expect(create)
      .toHaveBeenCalledTimes(2);
  });

  it("does not expose malformed response content in errors", async () => {
    const marker =
      "PRIVATE_PROVIDER_RESPONSE_MARKER";

    const result = await executeAnalysis(
      completion(
        '{"description":"' + marker
      )
    ).then(
      () => null,
      (error: unknown) => error
    );

    expect(result)
      .toBeInstanceOf(AiProviderError);

    expect(result)
      .toMatchObject({
        code: "AI_RESPONSE_FORMAT_INVALID"
      });

    expect(String(result))
      .not.toContain(marker);
  });

  it("does not mutate the original SDK completion", async () => {
    const original = completion(
      "Valid summary"
    );

    const before =
      JSON.stringify(original);

    await executeSummary(original);

    expect(JSON.stringify(original))
      .toBe(before);
  });
});
