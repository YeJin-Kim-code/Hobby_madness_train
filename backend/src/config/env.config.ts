import { loadAiConfig } from "./ai.config";
import { z } from "zod";

function isValidFrontendOrigin(value: string): boolean {
    try {
        const url = new URL(value);

        return (
            (
                url.protocol === "http:" ||
                url.protocol === "https:"
            ) &&
            url.origin === value &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
}

const environmentSchema = z.object({
    NODE_ENV: z.enum([
        "development",
        "test",
        "production",
    ]).default("development"),

    FRONTEND_URL: z.string()
        .min(1)
        .refine(isValidFrontendOrigin, {
            message: "Invalid frontend origin",
        }),
}).superRefine((data, context) => {
    if (
        data.NODE_ENV === "production" &&
        !data.FRONTEND_URL.startsWith("https://")
    ) {
        context.addIssue({
            code: "custom",
            path: ["FRONTEND_URL"],
            message: "Production requires HTTPS",
        });
    }
});

export type EnvironmentConfig =
    z.infer<typeof environmentSchema>;

export class EnvironmentValidationError extends Error {
    readonly fields: readonly string[];

    constructor(fields: readonly string[]) {
        super(
            "Invalid environment configuration: " +
            fields.join(", "),
        );

        this.name = "EnvironmentValidationError";
        this.fields = Object.freeze([...fields]);
    }
}

export function parseEnvironment(
    env: NodeJS.ProcessEnv = process.env,
): Readonly<EnvironmentConfig> {
    const result = environmentSchema.safeParse(env);

    if (!result.success) {
        const fields = [
            ...new Set(
                result.error.issues.map(issue =>
                    issue.path.map(String).join(".") ||
                    "environment",
                ),
            ),
        ];

        throw new EnvironmentValidationError(fields);
    }

    return Object.freeze(result.data);
}

function isAcceptableJwtSecret(value: string): boolean {
    const normalized = value.toLowerCase();

    const weakValues = [
        "secret",
        "jwtsecret",
        "jwt-secret",
        "changeme",
        "change-me",
        "password",
        "your-secret-key",
        "your-jwt-secret",
        "development-secret",
        "default-secret",
        "replace-me",
    ];

    return (
        Buffer.byteLength(value, "utf8") >= 32 &&
        value.trim() === value &&
        !weakValues.some(weak =>
            normalized === weak ||
            normalized.startsWith(weak + "-") ||
            normalized.startsWith(weak + "_"),
        ) &&
        new Set(value).size >= 8
    );
}

function jwtTtlSetting(
    defaultValue: number,
    maximum: number,
    minimum: number = 1,
) {
    return z.string()
        .regex(/^[1-9][0-9]*$/)
        .transform(Number)
        .pipe(
            z.number()
                .int()
                .min(minimum)
                .max(maximum),
        )
        .default(defaultValue);
}

const jwtEnvironmentSchema = z.object({
    JWT_SECRET: z.string().refine(
        isAcceptableJwtSecret,
        { message: "Invalid JWT secret" },
    ),

    JWT_ISSUER: z.string()
        .min(1)
        .max(256)
        .refine(value => value.trim() === value),

    JWT_AUDIENCE: z.string()
        .min(1)
        .max(256)
        .refine(value => value.trim() === value),

    ACCESS_TOKEN_TTL_SECONDS:
        jwtTtlSetting(900, 900, 60),

    REFRESH_TOKEN_TTL_SECONDS:
        jwtTtlSetting(604800, 604800),
});

export type JwtEnvironmentConfig =
    z.infer<typeof jwtEnvironmentSchema>;

export function parseJwtEnvironment(
    env: NodeJS.ProcessEnv = process.env,
): Readonly<JwtEnvironmentConfig> {
    const result = jwtEnvironmentSchema.safeParse(env);

    if (!result.success) {
        const fields = [
            ...new Set(
                result.error.issues.map(issue =>
                    issue.path.map(String).join(".") ||
                    "environment",
                ),
            ),
        ];

        throw new EnvironmentValidationError(fields);
    }

    return Object.freeze(result.data);
}

const databaseEnvironmentSchema = z.object({
    DB_HOST: z.string()
        .min(1)
        .max(253)
        .refine(value =>
            !/\s/.test(value) &&
            !value.includes("://") &&
            !value.includes("/") &&
            !value.includes("@"),
        ),

    DB_PORT: z.string()
        .regex(/^[0-9]+$/)
        .transform(Number)
        .pipe(z.number().int().min(1).max(65535))
        .default(3306),

    DB_USERNAME: z.string()
        .min(1)
        .refine(value => value.trim() === value),

    DB_PASSWORD: z.string()
        .min(1)
        .refine(value => value.trim().length > 0),

    DB_DATABASE: z.string()
        .min(1)
        .max(64)
        .regex(/^[a-zA-Z0-9_]+$/),
});

export type DatabaseEnvironmentConfig =
    z.infer<typeof databaseEnvironmentSchema>;

export function parseDatabaseEnvironment(
    env: NodeJS.ProcessEnv = process.env,
): Readonly<DatabaseEnvironmentConfig> {
    const result = databaseEnvironmentSchema.safeParse(env);

    if (!result.success) {
        const fields = [
            ...new Set(
                result.error.issues.map(issue =>
                    issue.path.map(String).join(".") ||
                    "environment",
                ),
            ),
        ];

        throw new EnvironmentValidationError(fields);
    }

    return Object.freeze(result.data);
}

export function validateStartupEnvironment(
    env: NodeJS.ProcessEnv = process.env,
): void {
    const common = parseEnvironment(env);

    parseJwtEnvironment(env);
    parseDatabaseEnvironment(env);

    if (common.NODE_ENV === "production") {
        const ai = loadAiConfig(env);

        if (
            !ai.available &&
            ai.reason !== "DISABLED"
        ) {
            throw new EnvironmentValidationError([
                "AI_CONFIGURATION",
            ]);
        }
    }
}

export function validateDatabaseSafety(
    options: {
        synchronize?: boolean;
        dropSchema?: boolean;
        migrationsRun?: boolean;
    },
    environment: string | undefined,
): void {
    if (environment !== "production") {
        return;
    }

    const unsafe: string[] = [];

    if (options.synchronize !== false) {
        unsafe.push("DB_SYNCHRONIZE");
    }

    if (options.dropSchema !== false) {
        unsafe.push("DB_DROP_SCHEMA");
    }

    if (options.migrationsRun !== false) {
        unsafe.push("DB_MIGRATIONS_RUN");
    }

    if (unsafe.length > 0) {
        throw new EnvironmentValidationError(unsafe);
    }
}
