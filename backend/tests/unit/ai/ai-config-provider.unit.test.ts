import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach
} from "vitest";

import {
  loadAiConfig
} from "../../../src/config/ai.config";

import {
  GroqProvider
} from "../../../src/services/groq.provider";

import type {
  getAiClient
} from "../../../src/config/ai-client";

import type {
  AiProviderRequest
} from "../../../src/services/ai-provider.types";

type AvailableClient = Extract<
  ReturnType<typeof getAiClient>,
  { available: true }
>;

const testKey =
  "gsk_unit_test_not_a_real_api_key_123456789";

function validEnv(
  overrides: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  return {
    AI_ENABLED: "true",
    GROQ_API_KEY: testKey,
    GROQ_MODEL: "openai/gpt-oss-20b",
    ...overrides
  };
}

function validConfig(
  overrides: NodeJS.ProcessEnv = {}
) {
  const result = loadAiConfig(
    validEnv(overrides)
  );

  expect(result.available).toBe(true);

  if (!result.available) {
    throw new Error(
      "Expected available AI configuration"
    );
  }

  return result.config;
}

function createProvider() {
  const config = validConfig();

  const create = vi.fn().mockResolvedValue({
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: "Mock provider response"
        }
      }
    ],
    usage: {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15
    }
  });

  const settings = {
    available: true,
    config,
    client: {
      chat: {
        completions: {
          create
        }
      }
    }
  } as unknown as AvailableClient;

  const resolver = vi.fn(
    (): ReturnType<typeof getAiClient> =>
      settings
  );

  const provider = new GroqProvider(
    resolver
  );

  return {
    config,
    provider,
    resolver,
    create
  };
}

const summaryRequest: AiProviderRequest = {
  operation: "POST_SUMMARY",
  systemPrompt: "Summarize the supplied text",
  userPrompt: "Unit test content",
  responseFormat: "text"
};

const analysisRequest: AiProviderRequest = {
  operation: "HOBBY_ANALYSIS",
  systemPrompt: "Analyze hobby records",
  userPrompt: "Unit test hobby records",
  responseFormat: "json"
};

describe("AI configuration and provider selection", () => {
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
    vi.unstubAllGlobals();
  });

  it("loads valid enabled AI configuration", () => {
    const result = loadAiConfig(validEnv());

    expect(result.available).toBe(true);
  });

  it("uses the configured Groq model", () => {
    const config = validConfig();

    expect(config.model)
      .toBe("openai/gpt-oss-20b");
  });

  it("uses the default timeout", () => {
    expect(validConfig().timeoutMs)
      .toBe(30000);
  });

  it("uses the default summary token budget", () => {
    expect(validConfig().summaryMaxTokens)
      .toBe(512);
  });

  it("uses the default analysis token budget", () => {
    expect(validConfig().analysisMaxTokens)
      .toBe(1024);
  });

  it("uses the default summary temperature", () => {
    expect(validConfig().summaryTemperature)
      .toBe(0.3);
  });

  it("uses the default analysis temperature", () => {
    expect(validConfig().analysisTemperature)
      .toBe(0.2);
  });

  it("accepts the minimum timeout", () => {
    expect(validConfig({
      AI_TIMEOUT_MS: "1000"
    }).timeoutMs).toBe(1000);
  });

  it("accepts the maximum timeout", () => {
    expect(validConfig({
      AI_TIMEOUT_MS: "60000"
    }).timeoutMs).toBe(60000);
  });

  it("rejects timeout below the minimum", () => {
    expect(loadAiConfig(validEnv({
      AI_TIMEOUT_MS: "999"
    })).available).toBe(false);
  });

  it("rejects timeout above the maximum", () => {
    expect(loadAiConfig(validEnv({
      AI_TIMEOUT_MS: "60001"
    })).available).toBe(false);
  });

  it("rejects nonnumeric timeout", () => {
    expect(loadAiConfig(validEnv({
      AI_TIMEOUT_MS: "invalid"
    })).available).toBe(false);
  });

  it("rejects fractional timeout", () => {
    expect(loadAiConfig(validEnv({
      AI_TIMEOUT_MS: "1000.5"
    })).available).toBe(false);
  });

  it("rejects missing API credentials", () => {
    const env = validEnv();

    delete env.GROQ_API_KEY;

    expect(loadAiConfig(env).available)
      .toBe(false);
  });

  it("rejects empty API credentials", () => {
    expect(loadAiConfig(validEnv({
      GROQ_API_KEY: ""
    })).available).toBe(false);
  });

  it("rejects whitespace-only API credentials", () => {
    expect(loadAiConfig(validEnv({
      GROQ_API_KEY: "   "
    })).available).toBe(false);
  });

  it("does not mutate supplied environment values", () => {
    const env = validEnv();

    const before = { ...env };

    loadAiConfig(env);

    expect(env).toEqual(before);
  });

  it("keeps independently loaded configurations isolated", () => {
    const first = validConfig({
      AI_TIMEOUT_MS: "1000"
    });

    const second = validConfig({
      AI_TIMEOUT_MS: "60000"
    });

    expect(first.timeoutMs).toBe(1000);
    expect(second.timeoutMs).toBe(60000);
  });

  it("constructs the provider without resolving its client eagerly", () => {
    const { provider, resolver, create } =
      createProvider();

    expect(provider)
      .toBeInstanceOf(GroqProvider);

    expect(resolver).not.toHaveBeenCalled();

    expect(create).not.toHaveBeenCalled();
  });

  it("resolves the injected provider client on generation", async () => {
    const { provider, resolver, create } =
      createProvider();

    await provider.generate(summaryRequest);

    expect(resolver)
      .toHaveBeenCalledTimes(1);

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("passes summary-specific settings to the provider", async () => {
    const { provider, config, create } =
      createProvider();

    await provider.generate(summaryRequest);

    expect(create).toHaveBeenCalledWith(
      {
        model: config.model,
        messages: [
          {
            role: "system",
            content: summaryRequest.systemPrompt
          },
          {
            role: "user",
            content: summaryRequest.userPrompt
          }
        ],
        temperature: config.summaryTemperature,
        max_completion_tokens:
          config.summaryMaxTokens,
        response_format: {
          type: "text"
        },
        stream: false
      },
      {}
    );
  });

  it("passes analysis-specific settings to the provider", async () => {
    const { provider, config, create } =
      createProvider();

    await provider.generate(analysisRequest);

    expect(create).toHaveBeenCalledWith(
      {
        model: config.model,
        messages: [
          {
            role: "system",
            content: analysisRequest.systemPrompt
          },
          {
            role: "user",
            content: analysisRequest.userPrompt
          }
        ],
        temperature: config.analysisTemperature,
        max_completion_tokens:
          config.analysisMaxTokens,
        response_format: {
          type: "json_object"
        },
        stream: false
      },
      {}
    );
  });

  it("uses the injected client for every generation", async () => {
    const { provider, resolver, create } =
      createProvider();

    await provider.generate(summaryRequest);
    await provider.generate(analysisRequest);

    expect(resolver)
      .toHaveBeenCalledTimes(2);

    expect(create)
      .toHaveBeenCalledTimes(2);

    expect(globalThis.fetch)
      .not.toHaveBeenCalled();
  });

  it("returns normalized output from the injected provider", async () => {
    const { provider } = createProvider();

    const result = await provider.generate(
      summaryRequest
    );

    expect(result).toEqual({
      content: "Mock provider response",
      finishReason: "stop",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15
      }
    });

    expect(globalThis.fetch)
      .not.toHaveBeenCalled();
  });
});
