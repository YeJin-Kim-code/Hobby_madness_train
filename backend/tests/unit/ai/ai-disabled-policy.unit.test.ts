import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach
} from "vitest";

const mocks = vi.hoisted(() => ({
  constructor: vi.fn(),
  create: vi.fn()
}));

vi.mock("groq-sdk", () => ({
  default: class MockGroq {
    static APIError = class extends Error {};
    static APIConnectionTimeoutError = class extends Error {};
    static APIUserAbortError = class extends Error {};

    chat = {
      completions: {
        create: mocks.create
      }
    };

    constructor(options: unknown) {
      mocks.constructor(options);
    }
  }
}));

import {
  loadAiConfig
} from "../../../src/config/ai.config";

import {
  createAiClient
} from "../../../src/config/ai-client";

import {
  GroqProvider
} from "../../../src/services/groq.provider";

import type {
  AiProviderRequest
} from "../../../src/services/ai-provider.types";

const fakeKey =
  "gsk_disabled_policy_unit_test_fake_key";

const disabledResult = {
  available: false,
  reason: "DISABLED"
};

function disabledEnv(
  overrides: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  return {
    AI_ENABLED: "false",
    GROQ_API_KEY: fakeKey,
    GROQ_MODEL: "openai/gpt-oss-20b",
    ...overrides
  };
}

const summaryRequest: AiProviderRequest = {
  operation: "POST_SUMMARY",
  systemPrompt: "Summarize content",
  userPrompt: "Disabled policy test",
  responseFormat: "text"
};

const analysisRequest: AiProviderRequest = {
  operation: "HOBBY_ANALYSIS",
  systemPrompt: "Analyze hobby records",
  userPrompt: "Disabled policy test",
  responseFormat: "json"
};

describe("AI disabled execution policy", () => {
  beforeEach(() => {
    mocks.constructor.mockReset();
    mocks.create.mockReset();

    mocks.create.mockRejectedValue(
      new Error("Unexpected provider execution")
    );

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
      vi.unstubAllEnvs();
    }
  });

  it("disables AI even when an API key exists", () => {
    expect(loadAiConfig(disabledEnv()))
      .toEqual(disabledResult);
  });

  it("disables AI when no API key exists", () => {
    expect(loadAiConfig({
      AI_ENABLED: "false"
    })).toEqual(disabledResult);
  });

  it("prioritizes disabled policy over invalid timeout", () => {
    expect(loadAiConfig(disabledEnv({
      AI_TIMEOUT_MS: "invalid"
    }))).toEqual(disabledResult);
  });

  it("prioritizes disabled policy over invalid model", () => {
    expect(loadAiConfig(disabledEnv({
      GROQ_MODEL: ""
    }))).toEqual(disabledResult);
  });

  it("prioritizes disabled policy over invalid token budgets", () => {
    expect(loadAiConfig(disabledEnv({
      AI_SUMMARY_MAX_TOKENS: "-1",
      AI_ANALYSIS_MAX_TOKENS: "invalid"
    }))).toEqual(disabledResult);
  });

  it("does not expose credentials in disabled configuration", () => {
    const result = loadAiConfig(
      disabledEnv()
    );

    expect(Object.keys(result).sort())
      .toEqual([
        "available",
        "reason"
      ]);

    expect(JSON.stringify(result))
      .not.toContain(fakeKey);
  });

  it("does not modify the supplied environment", () => {
    const env = disabledEnv();

    const before = { ...env };

    loadAiConfig(env);

    expect(env).toEqual(before);
  });

  it("rejects unsupported activation flags", () => {
    for (const flag of [
      "FALSE",
      "True",
      "0",
      "1",
      "yes",
      "no",
      "",
      " false "
    ]) {
      expect(loadAiConfig(disabledEnv({
        AI_ENABLED: flag
      }))).toEqual({
        available: false,
        reason: "INVALID_CONFIG"
      });
    }
  });

  it("does not construct an SDK client when disabled", () => {
    expect(createAiClient(disabledEnv()))
      .toEqual(disabledResult);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("does not construct an SDK client without credentials when disabled", () => {
    expect(createAiClient({
      AI_ENABLED: "false"
    })).toEqual(disabledResult);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();
  });

  it("does not construct an SDK client for invalid disabled settings", () => {
    expect(createAiClient(disabledEnv({
      AI_TIMEOUT_MS: "invalid",
      GROQ_MODEL: ""
    }))).toEqual(disabledResult);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();
  });

  it("keeps repeated disabled client requests free of SDK initialization", () => {
    for (let i = 0; i < 10; i++) {
      expect(createAiClient(disabledEnv()))
        .toEqual(disabledResult);
    }

    expect(mocks.constructor)
      .not.toHaveBeenCalled();

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("blocks summary generation when the injected client is disabled", async () => {
    const resolver = vi.fn(
      () => createAiClient(disabledEnv())
    );

    const provider = new GroqProvider(
      resolver
    );

    await expect(
      provider.generate(summaryRequest)
    ).rejects.toThrow();

    expect(resolver)
      .toHaveBeenCalledTimes(1);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("blocks hobby analysis when the injected client is disabled", async () => {
    const resolver = vi.fn(
      () => createAiClient(disabledEnv())
    );

    const provider = new GroqProvider(
      resolver
    );

    await expect(
      provider.generate(analysisRequest)
    ).rejects.toThrow();

    expect(resolver)
      .toHaveBeenCalledTimes(1);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("blocks concurrent disabled provider requests", async () => {
    const resolver = vi.fn(
      () => createAiClient(disabledEnv())
    );

    const provider = new GroqProvider(
      resolver
    );

    const results = await Promise.allSettled(
      Array.from(
        { length: 10 },
        (_, i) => provider.generate(
          i % 2 === 0
            ? summaryRequest
            : analysisRequest
        )
      )
    );

    expect(results.every(
      result => result.status === "rejected"
    )).toBe(true);

    expect(resolver)
      .toHaveBeenCalledTimes(10);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("reads disabled policy from the current process environment", () => {
    vi.stubEnv("AI_ENABLED", "false");

    vi.stubEnv("GROQ_API_KEY", fakeKey);

    expect(loadAiConfig())
      .toEqual(disabledResult);

    expect(createAiClient())
      .toEqual(disabledResult);

    expect(mocks.constructor)
      .not.toHaveBeenCalled();
  });

  it("allows valid configuration after explicit re-enabling", () => {
    expect(loadAiConfig(disabledEnv()))
      .toEqual(disabledResult);

    const result = loadAiConfig({
      ...disabledEnv(),
      AI_ENABLED: "true"
    });

    expect(result.available).toBe(true);
  });

  it("constructs only a mocked SDK client after re-enabling", () => {
    const result = createAiClient({
      ...disabledEnv(),
      AI_ENABLED: "true"
    });

    expect(result.available).toBe(true);

    expect(mocks.constructor)
      .toHaveBeenCalledTimes(1);

    expect(mocks.constructor)
      .toHaveBeenCalledWith({
        apiKey: fakeKey,
        timeout: 30000,
        maxRetries: 0
      });

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("blocks fresh client creation after returning to disabled state", () => {
    expect(createAiClient({
      ...disabledEnv(),
      AI_ENABLED: "true"
    }).available).toBe(true);

    expect(mocks.constructor)
      .toHaveBeenCalledTimes(1);

    expect(createAiClient(disabledEnv()))
      .toEqual(disabledResult);

    expect(mocks.constructor)
      .toHaveBeenCalledTimes(1);

    expect(mocks.create)
      .not.toHaveBeenCalled();
  });

  it("does not confuse missing credentials with explicit disabling", () => {
    expect(loadAiConfig({
      AI_ENABLED: "true"
    })).toEqual({
      available: false,
      reason: "MISSING_API_KEY"
    });

    expect(loadAiConfig({
      AI_ENABLED: "false"
    })).toEqual(disabledResult);
  });
});
