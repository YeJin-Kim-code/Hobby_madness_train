import { z } from "zod";

const integerSetting = (
    defaultValue: number,
    minimum: number,
    maximum: number,
) =>
    z.string()
        .regex(/^[0-9]+$/)
        .transform(Number)
        .pipe(z.number().int().min(minimum).max(maximum))
        .default(defaultValue);

const aiEnvironmentSchema = z.object({
    AI_ENABLED: z.enum(["true", "false"]).default("true"),

    GROQ_API_KEY: z.string().trim().optional(),

    GROQ_MODEL: z.string()
        .trim()
        .min(1)
        .max(100)
        .default("openai/gpt-oss-20b"),

    AI_TIMEOUT_MS: integerSetting(30000, 1000, 60000),

    AI_SUMMARY_MAX_TOKENS: integerSetting(512, 64, 4096),

    AI_ANALYSIS_MAX_TOKENS: integerSetting(1024, 64, 4096),
});

export interface AiConfig {
    readonly model: string;
    readonly timeoutMs: number;
    readonly maxRetries: 0;
    readonly summaryMaxTokens: number;
    readonly analysisMaxTokens: number;
    readonly summaryTemperature: number;
    readonly analysisTemperature: number;
}

export type AiConfigResult =
    | {
        readonly available: true;
        readonly config: AiConfig;
        readonly apiKey: string;
    }
    | {
        readonly available: false;
        readonly reason:
            | "DISABLED"
            | "MISSING_API_KEY"
            | "INVALID_CONFIG";
    };

export function loadAiConfig(
    env: NodeJS.ProcessEnv = process.env,
): AiConfigResult {
    if (env.AI_ENABLED === "false") {
        return {
            available: false,
            reason: "DISABLED",
        };
    }

    const parsed = aiEnvironmentSchema.safeParse(env);

    if (!parsed.success) {
        return {
            available: false,
            reason: "INVALID_CONFIG",
        };
    }

    const data = parsed.data;

    if (!data.GROQ_API_KEY) {
        return {
            available: false,
            reason: "MISSING_API_KEY",
        };
    }

    const config: AiConfig = Object.freeze({
        model: data.GROQ_MODEL,
        timeoutMs: data.AI_TIMEOUT_MS,
        maxRetries: 0,
        summaryMaxTokens: data.AI_SUMMARY_MAX_TOKENS,
        analysisMaxTokens: data.AI_ANALYSIS_MAX_TOKENS,
        summaryTemperature: 0.3,
        analysisTemperature: 0.2,
    });

    return {
        available: true,
        config,
        apiKey: data.GROQ_API_KEY,
    };
}