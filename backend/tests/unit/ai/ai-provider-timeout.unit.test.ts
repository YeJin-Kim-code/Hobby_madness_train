import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach
} from "vitest";

import Groq from "groq-sdk";

import {
  GroqProvider
} from "../../../src/services/groq.provider";

import {
  loadAiConfig
} from "../../../src/config/ai.config";

import type {
  getAiClient
} from "../../../src/config/ai-client";

import {
  mapGroqError
} from "../../../src/services/groq-error.mapper";

import {
  AiProviderError
} from "../../../src/services/ai-provider.error";

import type {
  AiProviderRequest
} from "../../../src/services/ai-provider.types";

type AvailableClient = Extract<
  ReturnType<typeof getAiClient>,
  { available: true }
>;

const summaryRequest: AiProviderRequest = {
  operation: "POST_SUMMARY",
  systemPrompt: "Summarize source",
  userPrompt: "Test data",
  responseFormat: "text"
};

const analysisRequest: AiProviderRequest = {
  operation: "HOBBY_ANALYSIS",
  systemPrompt: "Analyze records",
  userPrompt: "Test data",
  responseFormat: "json"
};

function env(
  overrides: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  return {
    AI_ENABLED: "true",
    GROQ_API_KEY: "gsk_fake_timeout_test",
    GROQ_MODEL: "openai/gpt-oss-20b",
    ...overrides
  };
}

function config(
  overrides: NodeJS.ProcessEnv = {}
) {
  const result = loadAiConfig(
    env(overrides)
  );

  if (!result.available) {
    throw new Error(
      "Expected available AI configuration"
    );
  }

  return result.config;
}

function timeoutError() {
  return new Groq.APIConnectionTimeoutError();
}

function statusError(status: number) {
  return new Groq.APIError(
    status,
    undefined,
    "Mock upstream error",
    undefined
  );
}

function successfulCompletion() {
  return {
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: "Recovered response"
        }
      }
    ]
  };
}

function createProvider() {
  const create = vi.fn()
    .mockResolvedValue(
      successfulCompletion()
    );

  const settings = {
    available: true,
    config: config(),
    client: {
      chat: {
        completions: {
          create
        }
      }
    }
  } as unknown as AvailableClient;

  const resolve = vi.fn(
    () => settings
  );

  return {
    provider: new GroqProvider(resolve),
    create,
    resolve
  };
}

async function expectErrorCode(
  execution: Promise<unknown>,
  code: string
) {
  const result = await execution.then(
    value => ({
      success: true as const,
      value
    }),
    (error: unknown) => ({
      success: false as const,
      error
    })
  );

  expect(result.success)
    .toBe(false);

  if (result.success) {
    throw new Error(
      "Expected provider failure"
    );
  }

  expect(result.error)
    .toBeInstanceOf(AiProviderError);

  expect(result.error)
    .toMatchObject({ code });
}

const validTimeouts = [
  "1000",
  "1001",
  "15000",
  "30000",
  "59999",
  "60000"
];

const invalidTimeouts = [
  "0",
  "999",
  "60001",
  "-1000",
  "1000.5",
  "NaN",
  "Infinity",
  "invalid"
];

describe("AI provider timeout policy", () => {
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
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("uses the default 30 second timeout", () => {
    expect(config().timeoutMs)
      .toBe(30000);
  });

  it("disables SDK automatic retries", () => {
    expect(config().maxRetries)
      .toBe(0);
  });

  it.each(validTimeouts)(
    "accepts timeout configuration %s",
    value => {
      expect(config({
        AI_TIMEOUT_MS: value
      }).timeoutMs)
        .toBe(Number(value));
    }
  );

  it.each(invalidTimeouts)(
    "rejects invalid timeout configuration %s",
    value => {
      expect(loadAiConfig(env({
        AI_TIMEOUT_MS: value
      }))).toMatchObject({
        available: false,
        reason: "INVALID_CONFIG"
      });
    }
  );

  it("maps SDK connection timeout errors", () => {
    expect(
      mapGroqError(timeoutError())
    ).toMatchObject({
      code: "AI_TIMEOUT"
    });
  });

  it("maps HTTP 408 to AI_TIMEOUT", () => {
    expect(
      mapGroqError(statusError(408))
    ).toMatchObject({
      code: "AI_TIMEOUT"
    });
  });

  it("maps HTTP 504 to AI_TIMEOUT", () => {
    expect(
      mapGroqError(statusError(504))
    ).toMatchObject({
      code: "AI_TIMEOUT"
    });
  });

  it("distinguishes SDK cancellation from timeout", () => {
    expect(
      mapGroqError(
        new Groq.APIUserAbortError()
      )
    ).toMatchObject({
      code: "AI_CANCELLED"
    });
  });

  it("preserves an existing timeout error", () => {
    const original =
      new AiProviderError("AI_TIMEOUT");

    expect(mapGroqError(original))
      .toBe(original);
  });

  it("does not classify ordinary errors as timeouts", () => {
    expect(
      mapGroqError(
        new Error("timeout")
      )
    ).toMatchObject({
      code: "AI_PROVIDER_ERROR"
    });
  });

  it("propagates summary SDK timeout failures", async () => {
    const { provider, create } =
      createProvider();

    create.mockRejectedValueOnce(
      timeoutError()
    );

    await expectErrorCode(
      provider.generate(summaryRequest),
      "AI_TIMEOUT"
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("propagates analysis SDK timeout failures", async () => {
    const { provider, create } =
      createProvider();

    create.mockRejectedValueOnce(
      timeoutError()
    );

    await expectErrorCode(
      provider.generate(analysisRequest),
      "AI_TIMEOUT"
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it.each([408, 504])(
    "propagates HTTP timeout status %i",
    async status => {
      const { provider, create } =
        createProvider();

      create.mockRejectedValueOnce(
        statusError(status)
      );

      await expectErrorCode(
        provider.generate(summaryRequest),
        "AI_TIMEOUT"
      );

      expect(create)
        .toHaveBeenCalledTimes(1);
    }
  );

  it("handles a simulated delayed SDK timeout", async () => {
    vi.useFakeTimers();

    const { provider, create } =
      createProvider();

    create.mockImplementationOnce(
      () => new Promise(
        (_resolve, reject) => {
          setTimeout(
            () => reject(timeoutError()),
            30000
          );
        }
      )
    );

    let settled = false;

    const execution = provider
      .generate(summaryRequest)
      .then(
        value => {
          settled = true;
          return value;
        },
        (error: unknown) => {
          settled = true;
          return error;
        }
      );

    await vi.advanceTimersByTimeAsync(
      29999
    );

    expect(settled)
      .toBe(false);

    await vi.advanceTimersByTimeAsync(
      1
    );

    expect(await execution)
      .toMatchObject({
        code: "AI_TIMEOUT"
      });

    expect(settled)
      .toBe(true);

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("accepts a simulated response before the deadline", async () => {
    vi.useFakeTimers();

    const { provider, create } =
      createProvider();

    create.mockImplementationOnce(
      () => new Promise(resolve => {
        setTimeout(
          () => resolve(
            successfulCompletion()
          ),
          29999
        );
      })
    );

    const execution =
      provider.generate(summaryRequest);

    await vi.advanceTimersByTimeAsync(
      29999
    );

    expect(await execution)
      .toMatchObject({
        content: "Recovered response",
        finishReason: "stop"
      });

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects an already aborted request before SDK execution", async () => {
    const { provider, create, resolve } =
      createProvider();

    const controller =
      new AbortController();

    controller.abort();

    await expectErrorCode(
      provider.generate({
        ...summaryRequest,
        signal: controller.signal
      }),
      "AI_CANCELLED"
    );

    expect(resolve)
      .not.toHaveBeenCalled();

    expect(create)
      .not.toHaveBeenCalled();
  });

  it("forwards AbortSignal to the SDK", async () => {
    const { provider, create } =
      createProvider();

    const controller =
      new AbortController();

    await provider.generate({
      ...summaryRequest,
      signal: controller.signal
    });

    expect(create)
      .toHaveBeenCalledWith(
        expect.any(Object),
        {
          signal: controller.signal
        }
      );
  });

  it("rejects SDK results arriving after cancellation", async () => {
    const { provider, create } =
      createProvider();

    const controller =
      new AbortController();

    create.mockImplementationOnce(
      async () => {
        controller.abort();

        return successfulCompletion();
      }
    );

    await expectErrorCode(
      provider.generate({
        ...summaryRequest,
        signal: controller.signal
      }),
      "AI_CANCELLED"
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("propagates SDK abort errors as cancellation", async () => {
    const { provider, create } =
      createProvider();

    create.mockRejectedValueOnce(
      new Groq.APIUserAbortError()
    );

    await expectErrorCode(
      provider.generate(summaryRequest),
      "AI_CANCELLED"
    );
  });

  it("recovers after a timeout failure", async () => {
    const { provider, create } =
      createProvider();

    create.mockRejectedValueOnce(
      timeoutError()
    );

    await expectErrorCode(
      provider.generate(summaryRequest),
      "AI_TIMEOUT"
    );

    expect(
      await provider.generate(
        summaryRequest
      )
    ).toMatchObject({
      content: "Recovered response",
      finishReason: "stop"
    });

    expect(create)
      .toHaveBeenCalledTimes(2);
  });

  it("isolates concurrent timeout and successful requests", async () => {
    const { provider, create } =
      createProvider();

    create
      .mockRejectedValueOnce(
        timeoutError()
      )
      .mockResolvedValueOnce(
        successfulCompletion()
      );

    const results =
      await Promise.allSettled([
        provider.generate(summaryRequest),
        provider.generate(analysisRequest)
      ]);

    expect(results[0])
      .toMatchObject({
        status: "rejected",
        reason: {
          code: "AI_TIMEOUT"
        }
      });

    expect(results[1])
      .toMatchObject({
        status: "fulfilled",
        value: {
          content: "Recovered response"
        }
      });

    expect(create)
      .toHaveBeenCalledTimes(2);
  });

  it("does not expose upstream timeout details", () => {
    const marker =
      "PRIVATE_UPSTREAM_TIMEOUT_DETAIL";

    const original =
      new Groq.APIError(
        504,
        undefined,
        marker,
        undefined
      );

    const mapped =
      mapGroqError(original);

    expect(mapped)
      .toMatchObject({
        code: "AI_TIMEOUT"
      });

    expect(String(mapped))
      .not.toContain(marker);
  });
});
