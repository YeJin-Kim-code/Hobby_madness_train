import Groq from "groq-sdk";

import {
    loadAiConfig,
    type AiConfig,
} from "./ai.config";

export type AiClientResult =
    | {
        readonly available: true;
        readonly client: Groq;
        readonly config: AiConfig;
    }
    | {
        readonly available: false;
        readonly reason:
            | "DISABLED"
            | "MISSING_API_KEY"
            | "INVALID_CONFIG"
            | "CLIENT_INITIALIZATION_FAILED";
    };

export function createAiClient(
    env: NodeJS.ProcessEnv = process.env,
): AiClientResult {
    const settings = loadAiConfig(env);

    if (!settings.available) {
        return settings;
    }

    try {
        const client = new Groq({
            apiKey: settings.apiKey,
            timeout: settings.config.timeoutMs,
            maxRetries: settings.config.maxRetries,
        });

        return {
            available: true,
            client,
            config: settings.config,
        };
    } catch {
        return {
            available: false,
            reason: "CLIENT_INITIALIZATION_FAILED",
        };
    }
}

let cachedClient: AiClientResult | undefined;

export function getAiClient(): AiClientResult {
    if (cachedClient?.available) {
        return cachedClient;
    }

    const result = createAiClient();

    if (result.available) {
        cachedClient = result;
    }

    return result;
}