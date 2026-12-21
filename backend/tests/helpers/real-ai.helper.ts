import { createRequire } from "node:module";
import { resolve } from "node:path";

import {
  createAiProviderMock
} from "./ai-fault.helper";

type AiMock = ReturnType<typeof createAiProviderMock>;

const loadCompiled = createRequire(
  resolve("package.json")
);

export const TEST_AI_MODEL =
  "hobbystamp-integration-test-model";

export async function withMockAi<T>(
  mock: AiMock,
  execute: () => Promise<T>
): Promise<T> {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("AI mocking requires NODE_ENV=test");
  }

  if (
    process.env.DB_HOST !== "127.0.0.1" ||
    process.env.DB_DATABASE !== "hobbystamp_test" ||
    process.env.DB_USERNAME !== "hobbystamp_test_user"
  ) {
    throw new Error("Unsafe AI integration environment");
  }

  const providerModule = loadCompiled(
    "./dist/services/groq.provider.js"
  );

  const prototype =
    providerModule.GroqProvider?.prototype;

  if (!prototype) {
    throw new Error("Compiled GroqProvider missing");
  }

  const originalGenerate =
    Object.getOwnPropertyDescriptor(
      prototype,
      "generate"
    );

  if (
    !originalGenerate ||
    typeof originalGenerate.value !== "function" ||
    !originalGenerate.configurable
  ) {
    throw new Error("Unexpected GroqProvider descriptor");
  }

  const keys = [
    "AI_ENABLED",
    "GROQ_API_KEY",
    "GROQ_MODEL",
    "AI_TIMEOUT_MS",
    "AI_SUMMARY_MAX_TOKENS",
    "AI_ANALYSIS_MAX_TOKENS"
  ] as const;

  const previous = new Map(
    keys.map(key => [key, process.env[key]])
  );

  try {
    Object.defineProperty(
      prototype,
      "generate",
      {
        ...originalGenerate,
        value: mock.generate
      }
    );

    if (prototype.generate !== mock.generate) {
      throw new Error("AI mock injection failed");
    }

    process.env.AI_ENABLED = "true";

    process.env.GROQ_API_KEY =
      "integration-test-placeholder-not-a-real-key";

    process.env.GROQ_MODEL = TEST_AI_MODEL;
    process.env.AI_TIMEOUT_MS = "30000";
    process.env.AI_SUMMARY_MAX_TOKENS = "512";
    process.env.AI_ANALYSIS_MAX_TOKENS = "1024";

    return await execute();
  } finally {
    try {
      Object.defineProperty(
        prototype,
        "generate",
        originalGenerate
      );
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  }
}
