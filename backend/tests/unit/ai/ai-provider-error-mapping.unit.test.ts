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
  AiProviderError,
  type AiProviderErrorCode
} from "../../../src/services/ai-provider.error";

import type {
  AiProviderRequest
} from "../../../src/services/ai-provider.types";

type AvailableClient = Extract<
  ReturnType<typeof getAiClient>,
  { available: true }
>;

const safeMessages = {
  AI_DISABLED:
    "AI feature is disabled.",
  AI_UNAVAILABLE:
    "AI service is unavailable.",
  AI_TIMEOUT:
    "AI request timed out.",
  AI_PROVIDER_ERROR:
    "AI provider request failed.",
  AI_RESPONSE_FORMAT_INVALID:
    "AI provider response is invalid.",
  AI_CANCELLED:
    "AI request was cancelled."
} satisfies Record<
  AiProviderErrorCode,
  string
>;

const codes = Object.keys(
  safeMessages
) as AiProviderErrorCode[];

const statusCases: Array<{
  status: number;
  code: AiProviderErrorCode;
}> = [
  { status: 400, code: "AI_PROVIDER_ERROR" },
  { status: 401, code: "AI_UNAVAILABLE" },
  { status: 402, code: "AI_PROVIDER_ERROR" },
  { status: 403, code: "AI_UNAVAILABLE" },
  { status: 404, code: "AI_PROVIDER_ERROR" },
  { status: 405, code: "AI_PROVIDER_ERROR" },
  { status: 408, code: "AI_TIMEOUT" },
  { status: 409, code: "AI_PROVIDER_ERROR" },
  { status: 413, code: "AI_PROVIDER_ERROR" },
  { status: 422, code: "AI_PROVIDER_ERROR" },
  { status: 429, code: "AI_PROVIDER_ERROR" },
  { status: 500, code: "AI_PROVIDER_ERROR" },
  { status: 501, code: "AI_PROVIDER_ERROR" },
  { status: 502, code: "AI_PROVIDER_ERROR" },
  { status: 503, code: "AI_PROVIDER_ERROR" },
  { status: 504, code: "AI_TIMEOUT" },
  { status: 505, code: "AI_PROVIDER_ERROR" }
];

const marker =
  "PRIVATE_UPSTREAM_ERROR_MARKER";

const unknownErrors = [
  { name: "ordinary Error", value: new Error(marker) },
  { name: "TypeError", value: new TypeError(marker) },
  { name: "RangeError", value: new RangeError(marker) },
  { name: "SyntaxError", value: new SyntaxError(marker) },
  { name: "string", value: marker },
  { name: "number", value: 123 },
  { name: "boolean", value: true },
  { name: "null", value: null },
  { name: "undefined", value: undefined },
  { name: "array", value: [marker] },
  {
    name: "plain object",
    value: { message: marker }
  },
  {
    name: "spoofed timeout",
    value: {
      name: "APIConnectionTimeoutError",
      message: marker
    }
  },
  {
    name: "spoofed HTTP status",
    value: {
      status: 401,
      message: marker
    }
  },
  {
    name: "spoofed internal code",
    value: {
      code: "AI_TIMEOUT",
      message: marker
    }
  }
];

const summaryRequest: AiProviderRequest = {
  operation: "POST_SUMMARY",
  systemPrompt: "Summarize source",
  userPrompt: "Test data",
  responseFormat: "text"
};

const analysisRequest: AiProviderRequest = {
  operation: "HOBBY_ANALYSIS",
  systemPrompt: "Analyze source",
  userPrompt: "Test records",
  responseFormat: "json"
};

function statusError(status: number) {
  return new Groq.APIError(
    status,
    {
      error: {
        message: marker,
        apiKey: "gsk_fake_sensitive_value"
      }
    },
    marker,
    undefined
  );
}

function expectSafeError(
  error: unknown,
  code: AiProviderErrorCode
) {
  expect(error)
    .toBeInstanceOf(AiProviderError);

  expect(error)
    .toBeInstanceOf(Error);

  expect(error)
    .toMatchObject({
      name: "AiProviderError",
      code,
      message: safeMessages[code]
    });

  expect(String(error))
    .not.toContain(marker);

  expect(JSON.stringify(error))
    .not.toContain(marker);

  expect(JSON.stringify(error))
    .not.toContain("gsk_fake_sensitive_value");
}

function createProvider() {
  const result = loadAiConfig({
    AI_ENABLED: "true",
    GROQ_API_KEY: "gsk_fake_mapping_test",
    GROQ_MODEL: "openai/gpt-oss-20b"
  });

  if (!result.available) {
    throw new Error(
      "Mock configuration unavailable"
    );
  }

  const create = vi.fn()
    .mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: "Recovered response"
          }
        }
      ]
    });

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

async function captureError(
  execution: Promise<unknown>
): Promise<unknown> {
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

  if (result.success) {
    throw new Error(
      "Expected provider rejection"
    );
  }

  return result.error;
}

describe("AI provider error mapping", () => {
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

  it.each(codes)(
    "uses the approved safe message for %s",
    code => {
      expectSafeError(
        new AiProviderError(code),
        code
      );
    }
  );

  it.each(codes)(
    "preserves existing provider errors: %s",
    code => {
      const original =
        new AiProviderError(code);

      expect(mapGroqError(original))
        .toBe(original);
    }
  );

  it.each(statusCases)(
    "maps HTTP $status to $code",
    ({ status, code }) => {
      expectSafeError(
        mapGroqError(
          statusError(status)
        ),
        code
      );
    }
  );

  it.each(unknownErrors)(
    "safely maps unknown error: $name",
    ({ value }) => {
      expectSafeError(
        mapGroqError(value),
        "AI_PROVIDER_ERROR"
      );
    }
  );

  it.each(statusCases)(
    "propagates summary HTTP $status as $code",
    async ({ status, code }) => {
      const { provider, create } =
        createProvider();

      create.mockRejectedValueOnce(
        statusError(status)
      );

      const error = await captureError(
        provider.generate(summaryRequest)
      );

      expectSafeError(error, code);

      expect(create)
        .toHaveBeenCalledTimes(1);
    }
  );

  it.each(statusCases)(
    "propagates analysis HTTP $status as $code",
    async ({ status, code }) => {
      const { provider, create } =
        createProvider();

      create.mockRejectedValueOnce(
        statusError(status)
      );

      const error = await captureError(
        provider.generate(analysisRequest)
      );

      expectSafeError(error, code);

      expect(create)
        .toHaveBeenCalledTimes(1);
    }
  );

  it("maps SDK timeout errors safely", () => {
    expectSafeError(
      mapGroqError(
        new Groq.APIConnectionTimeoutError()
      ),
      "AI_TIMEOUT"
    );
  });

  it("maps SDK cancellation errors safely", () => {
    expectSafeError(
      mapGroqError(
        new Groq.APIUserAbortError()
      ),
      "AI_CANCELLED"
    );
  });

  it("does not retain the upstream error as cause", () => {
    const mapped =
      mapGroqError(statusError(500));

    expect(mapped.cause)
      .toBeUndefined();

    expect(mapped.stack)
      .not.toContain(marker);
  });

  it("does not mutate the upstream error", () => {
    const original =
      statusError(429);

    const before = {
      message: original.message,
      status: original.status,
      stack: original.stack
    };

    mapGroqError(original);

    expect({
      message: original.message,
      status: original.status,
      stack: original.stack
    }).toEqual(before);
  });

  it("produces independent mapped error objects", () => {
    const original =
      statusError(500);

    const first =
      mapGroqError(original);

    const second =
      mapGroqError(original);

    expect(first)
      .not.toBe(second);

    expect(first.code)
      .toBe(second.code);

    expect(first.message)
      .toBe(second.message);
  });

  it("propagates unknown SDK failures safely", async () => {
    const { provider, create } =
      createProvider();

    create.mockRejectedValueOnce({
      message: marker,
      status: 401
    });

    expectSafeError(
      await captureError(
        provider.generate(summaryRequest)
      ),
      "AI_PROVIDER_ERROR"
    );

    expect(create)
      .toHaveBeenCalledTimes(1);
  });

  it("preserves internal provider error identity", async () => {
    const { provider, create } =
      createProvider();

    const original =
      new AiProviderError(
        "AI_RESPONSE_FORMAT_INVALID"
      );

    create.mockRejectedValueOnce(
      original
    );

    expect(
      await captureError(
        provider.generate(summaryRequest)
      )
    ).toBe(original);
  });

  it("maps disabled configuration without SDK execution", async () => {
    const resolve = vi.fn(
      (): ReturnType<typeof getAiClient> => ({
        available: false,
        reason: "DISABLED"
      })
    );

    const provider =
      new GroqProvider(resolve);

    expectSafeError(
      await captureError(
        provider.generate(summaryRequest)
      ),
      "AI_DISABLED"
    );

    expect(resolve)
      .toHaveBeenCalledTimes(1);
  });

  it.each([
    "MISSING_API_KEY",
    "INVALID_CONFIG",
    "CLIENT_INITIALIZATION_FAILED"
  ] as const)(
    "maps unavailable configuration: %s",
    async reason => {
      const resolve = vi.fn(
        (): ReturnType<typeof getAiClient> => ({
          available: false,
          reason
        })
      );

      const provider =
        new GroqProvider(resolve);

      expectSafeError(
        await captureError(
          provider.generate(analysisRequest)
        ),
        "AI_UNAVAILABLE"
      );

      expect(resolve)
        .toHaveBeenCalledTimes(1);
    }
  );

  it("recovers after consecutive upstream failures", async () => {
    const { provider, create } =
      createProvider();

    create
      .mockRejectedValueOnce(
        statusError(401)
      )
      .mockRejectedValueOnce(
        statusError(429)
      )
      .mockRejectedValueOnce(
        statusError(503)
      );

    for (const code of [
      "AI_UNAVAILABLE",
      "AI_PROVIDER_ERROR",
      "AI_PROVIDER_ERROR"
    ] as const) {
      expectSafeError(
        await captureError(
          provider.generate(summaryRequest)
        ),
        code
      );
    }

    expect(
      await provider.generate(
        summaryRequest
      )
    ).toMatchObject({
      content: "Recovered response",
      finishReason: "stop"
    });

    expect(create)
      .toHaveBeenCalledTimes(4);
  });

  it("isolates different concurrent provider failures", async () => {
    const { provider, create } =
      createProvider();

    create
      .mockRejectedValueOnce(
        statusError(401)
      )
      .mockRejectedValueOnce(
        statusError(504)
      )
      .mockRejectedValueOnce(
        statusError(429)
      );

    const results =
      await Promise.all([
        captureError(
          provider.generate(summaryRequest)
        ),
        captureError(
          provider.generate(analysisRequest)
        ),
        captureError(
          provider.generate(summaryRequest)
        )
      ]);

    expectSafeError(
      results[0],
      "AI_UNAVAILABLE"
    );

    expectSafeError(
      results[1],
      "AI_TIMEOUT"
    );

    expectSafeError(
      results[2],
      "AI_PROVIDER_ERROR"
    );

    expect(create)
      .toHaveBeenCalledTimes(3);
  });
});
