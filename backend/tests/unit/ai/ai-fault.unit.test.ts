import {
  describe,
  expect,
  it,
  vi
} from "vitest";

import {
  createAiProviderMock,
  createDeferredAiResponse,
  AiInjectedError
} from "../../helpers/ai-fault.helper";

describe("AI provider mock", () => {
  it("returns a successful response", async () => {
    const mock = createAiProviderMock([
      {
        kind: "success",
        content: "Test summary"
      }
    ]);

    await expect(mock.generate())
      .resolves.toEqual({
        content: "Test summary",
        finishReason: "stop"
      });
  });

  it("supports custom finish reasons", async () => {
    const mock = createAiProviderMock([
      {
        kind: "success",
        content: "Partial response",
        finishReason: "length"
      }
    ]);

    expect(
      (await mock.generate()).finishReason
    ).toBe("length");
  });

  it("returns an empty response", async () => {
    const mock = createAiProviderMock([
      { kind: "empty" }
    ]);

    expect(
      (await mock.generate()).content
    ).toBe("");
  });

  it("returns malformed JSON", async () => {
    const mock = createAiProviderMock([
      { kind: "malformed" }
    ]);

    const result = await mock.generate();

    expect(() =>
      JSON.parse(result.content)
    ).toThrow();
  });

  it.each([
    ["timeout", "ETIMEDOUT", 504],
    ["rate-limit", "RATE_LIMIT", 429],
    ["unavailable", "PROVIDER_UNAVAILABLE", 503],
    ["failure", "PROVIDER_FAILURE", 500]
  ] as const)(
    "injects %s errors",
    async (kind, code, status) => {
      const mock = createAiProviderMock([
        { kind }
      ]);

      await expect(mock.generate())
        .rejects.toMatchObject({
          name: "AiInjectedError",
          code,
          status
        });
    }
  );

  it("tracks provider calls", async () => {
    const mock = createAiProviderMock([
      {
        kind: "success",
        content: "Summary"
      }
    ]);

    expect(mock.callCount()).toBe(0);

    await mock.generate({
      prompt: "Test prompt"
    });

    expect(mock.callCount()).toBe(1);

    expect(mock.generate)
      .toHaveBeenCalledWith({
        prompt: "Test prompt"
      });
  });

  it("tracks failed provider calls", async () => {
    const mock = createAiProviderMock([
      { kind: "failure" }
    ]);

    await expect(mock.generate())
      .rejects.toBeInstanceOf(
        AiInjectedError
      );

    expect(mock.callCount()).toBe(1);
  });

  it("consumes scenarios in order", async () => {
    const mock = createAiProviderMock([
      { kind: "failure" },
      {
        kind: "success",
        content: "Recovered"
      }
    ]);

    await expect(mock.generate())
      .rejects.toThrow();

    await expect(mock.generate())
      .resolves.toMatchObject({
        content: "Recovered"
      });

    expect(mock.pendingCount()).toBe(0);
  });

  it("supports adding new scenarios", async () => {
    const mock = createAiProviderMock();

    mock.enqueue({
      kind: "success",
      content: "Added response"
    });

    expect(mock.pendingCount()).toBe(1);

    expect(
      (await mock.generate()).content
    ).toBe("Added response");
  });

  it("fails closed when scenarios are exhausted", async () => {
    const mock = createAiProviderMock();

    await expect(mock.generate())
      .rejects.toThrow(
        "No AI mock scenario configured"
      );
  });

  it("isolates independent mock instances", async () => {
    const first = createAiProviderMock([
      {
        kind: "success",
        content: "First"
      }
    ]);

    const second = createAiProviderMock([
      {
        kind: "success",
        content: "Second"
      }
    ]);

    await first.generate();

    expect(first.callCount()).toBe(1);
    expect(second.callCount()).toBe(0);
    expect(second.pendingCount()).toBe(1);
  });

  it("resets call history and queued scenarios", async () => {
    const mock = createAiProviderMock([
      { kind: "empty" },
      { kind: "empty" }
    ]);

    await mock.generate();

    mock.reset();

    expect(mock.callCount()).toBe(0);
    expect(mock.pendingCount()).toBe(0);
  });

  it("does not mutate supplied scenario arrays", async () => {
    const scenarios = [
      { kind: "empty" as const }
    ];

    const mock =
      createAiProviderMock(scenarios);

    await mock.generate();

    expect(scenarios).toHaveLength(1);
  });

  it("copies scenario values", async () => {
    const scenario = {
      kind: "success" as const,
      content: "Original"
    };

    const mock =
      createAiProviderMock([scenario]);

    scenario.content = "Changed";

    expect(
      (await mock.generate()).content
    ).toBe("Original");
  });

  it("supports deterministic response delays", async () => {
    vi.useFakeTimers();

    try {
      const mock = createAiProviderMock([
        {
          kind: "success",
          content: "Delayed",
          delayMs: 1000
        }
      ]);

      let completed = false;

      const result = mock.generate()
        .then(value => {
          completed = true;
          return value;
        });

      await vi.advanceTimersByTimeAsync(999);

      expect(completed).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(
        (await result).content
      ).toBe("Delayed");

      expect(completed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    -1,
    5001,
    1.5,
    NaN,
    Infinity
  ])("rejects invalid delay %s", delayMs => {
    expect(() =>
      createAiProviderMock([
        {
          kind: "success",
          content: "Invalid delay",
          delayMs
        }
      ])
    ).toThrow(
      "Invalid mock delay"
    );
  });
});

describe("Deferred AI response", () => {
  it("starts in a pending state", () => {
    const deferred =
      createDeferredAiResponse();

    expect(deferred.isSettled())
      .toBe(false);
  });

  it("resolves a controlled response", async () => {
    const deferred =
      createDeferredAiResponse();

    deferred.resolve({
      content: "Released",
      finishReason: "stop"
    });

    await expect(deferred.promise)
      .resolves.toEqual({
        content: "Released",
        finishReason: "stop"
      });

    expect(deferred.isSettled())
      .toBe(true);
  });

  it("rejects a controlled response", async () => {
    const deferred =
      createDeferredAiResponse();

    const assertion = expect(
      deferred.promise
    ).rejects.toThrow(
      "Injected failure"
    );

    deferred.reject(
      new Error("Injected failure")
    );

    await assertion;

    expect(deferred.isSettled())
      .toBe(true);
  });

  it("rejects duplicate settlement", async () => {
    const deferred =
      createDeferredAiResponse();

    deferred.resolve({
      content: "First",
      finishReason: "stop"
    });

    expect(() =>
      deferred.resolve({
        content: "Second",
        finishReason: "stop"
      })
    ).toThrow(
      "Deferred response already settled"
    );

    await deferred.promise;
  });

  it("supports independent concurrent responses", async () => {
    const first =
      createDeferredAiResponse();

    const second =
      createDeferredAiResponse();

    second.resolve({
      content: "Second",
      finishReason: "stop"
    });

    expect(first.isSettled())
      .toBe(false);

    first.resolve({
      content: "First",
      finishReason: "stop"
    });

    const results = await Promise.all([
      first.promise,
      second.promise
    ]);

    expect(
      results.map(result => result.content)
    ).toEqual([
      "First",
      "Second"
    ]);
  });
});
