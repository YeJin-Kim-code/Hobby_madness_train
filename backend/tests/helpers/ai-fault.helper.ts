import { vi } from "vitest";

export type AiMockResponse = {
  content: string;
  finishReason: string;
};

export type AiFaultCode =
  | "ETIMEDOUT"
  | "RATE_LIMIT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_FAILURE";

export type AiMockScenario =
  | {
      kind: "success";
      content: string;
      finishReason?: string;
      delayMs?: number;
    }
  | {
      kind: "empty";
    }
  | {
      kind: "malformed";
    }
  | {
      kind: "timeout";
    }
  | {
      kind: "rate-limit";
    }
  | {
      kind: "unavailable";
    }
  | {
      kind: "failure";
    };

export class AiInjectedError extends Error {
  readonly code: AiFaultCode;
  readonly status: number;

  constructor(
    code: AiFaultCode,
    status: number
  ) {
    super("Injected AI failure: " + code);

    this.name = "AiInjectedError";
    this.code = code;
    this.status = status;
  }
}

function validateScenario(
  scenario: AiMockScenario
): AiMockScenario {
  if (
    scenario.kind === "success" &&
    scenario.delayMs !== undefined &&
    (
      !Number.isSafeInteger(scenario.delayMs) ||
      scenario.delayMs < 0 ||
      scenario.delayMs > 5000
    )
  ) {
    throw new Error(
      "Invalid mock delay"
    );
  }

  return Object.freeze({
    ...scenario
  });
}

async function executeScenario(
  scenario: AiMockScenario
): Promise<AiMockResponse> {
  switch (scenario.kind) {
    case "success": {
      if (
        scenario.delayMs !== undefined &&
        scenario.delayMs > 0
      ) {
        await new Promise<void>(resolve => {
          setTimeout(
            resolve,
            scenario.delayMs
          );
        });
      }

      return {
        content: scenario.content,
        finishReason:
          scenario.finishReason ?? "stop"
      };
    }

    case "empty":
      return {
        content: "",
        finishReason: "stop"
      };

    case "malformed":
      return {
        content: "{invalid-json",
        finishReason: "stop"
      };

    case "timeout":
      throw new AiInjectedError(
        "ETIMEDOUT",
        504
      );

    case "rate-limit":
      throw new AiInjectedError(
        "RATE_LIMIT",
        429
      );

    case "unavailable":
      throw new AiInjectedError(
        "PROVIDER_UNAVAILABLE",
        503
      );

    case "failure":
      throw new AiInjectedError(
        "PROVIDER_FAILURE",
        500
      );
  }
}

export function createAiProviderMock(
  initialScenarios: AiMockScenario[] = []
) {
  let queue = initialScenarios.map(
    validateScenario
  );

  const generate = vi.fn(
    async (
      ..._args: unknown[]
    ): Promise<AiMockResponse> => {
      const scenario = queue.shift();

      if (!scenario) {
        throw new Error(
          "No AI mock scenario configured"
        );
      }

      return executeScenario(scenario);
    }
  );

  return Object.freeze({
    generate,

    enqueue(
      ...scenarios: AiMockScenario[]
    ) {
      queue.push(
        ...scenarios.map(validateScenario)
      );
    },

    pendingCount() {
      return queue.length;
    },

    callCount() {
      return generate.mock.calls.length;
    },

    reset() {
      queue = [];
      generate.mockClear();
    }
  });
}

export type AiProviderMock =
  ReturnType<typeof createAiProviderMock>;

export function createDeferredAiResponse() {
  let resolveResponse!:
    (value: AiMockResponse) => void;

  let rejectResponse!:
    (reason: Error) => void;

  let settled = false;

  const promise = new Promise<AiMockResponse>(
    (resolve, reject) => {
      resolveResponse = resolve;
      rejectResponse = reject;
    }
  );

  return Object.freeze({
    promise,

    resolve(value: AiMockResponse) {
      if (settled) {
        throw new Error(
          "Deferred response already settled"
        );
      }

      settled = true;
      resolveResponse(value);
    },

    reject(reason: Error) {
      if (settled) {
        throw new Error(
          "Deferred response already settled"
        );
      }

      settled = true;
      rejectResponse(reason);
    },

    isSettled() {
      return settled;
    }
  });
}
