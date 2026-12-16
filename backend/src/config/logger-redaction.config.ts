export const REDACTED_VALUE = "[REDACTED]";

export const SENSITIVE_LOG_KEYS = [
    "password",
    "passwordHash",
    "password_hash",
    "newPassword",
    "currentPassword",
    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "token",
    "authorization",
    "Authorization",
    "cookie",
    "Cookie",
    "set-cookie",
    "Set-Cookie",
    "jwtSecret",
    "JWT_SECRET",
    "secret",
    "clientSecret",
    "apiKey",
    "api_key",
    "GROQ_API_KEY",
    "DB_PASSWORD",
    "DB_USERNAME",
    "DB_USER",
    "DB_HOST",
    "DB_DATABASE",
    "databaseUrl",
    "DATABASE_URL",
    "email",
    "idempotencyKey",
    "idempotency-key",
    "Idempotency-Key",
    "prompt",
    "systemPrompt",
    "userPrompt",
    "aiResponse",
    "providerResponse",
] as const;

export function createLoggerRedaction() {
    const paths = new Set<string>();

    for (const key of SENSITIVE_LOG_KEYS) {
        const segment = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)
            ? key
            : `[${JSON.stringify(key)}]`;

        const append = (prefix: string) =>
            segment.startsWith("[")
                ? `${prefix}${segment}`
                : `${prefix}.${segment}`;

        paths.add(segment);
        paths.add(append("*"));
        paths.add(append("*.*"));
        paths.add(append("*.*.*"));
    }

    return {
        paths: [...paths],
        censor: REDACTED_VALUE,
        remove: false,
    };
}
