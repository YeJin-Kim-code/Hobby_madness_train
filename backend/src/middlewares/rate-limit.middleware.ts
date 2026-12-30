import { verifyAccessToken } from "../utils/access-token.util";
import { createUserRateLimitKey } from "../utils/rate-limit-key.util";
import type {
    RequestHandler,
} from "express";

import { AppDataSource } from "../config/data-source";

import {
    parseRateLimitConfig,
} from "../config/rate-limit.config";

import type {
    RateLimitScope,
} from "../config/rate-limit.config";

import {
    consumeRateLimit,
} from "../services/rate-limit.service";

import {
    createRequestIpRateLimitKey,
} from "../utils/rate-limit-key.util";

import {
    enforceRateLimitResult,
    createRateLimitUnavailableError,
} from "../utils/rate-limit-response.util";

import {
    getRequestLogger,
} from "../utils/request-context";

type IpRateLimitScope = Exclude<
    RateLimitScope,
    "AUTHENTICATED"
>;

interface RateLimitDependencies {
    readonly consume: typeof consumeRateLimit;
    readonly getConfig: typeof parseRateLimitConfig;
}

const defaultDependencies: RateLimitDependencies = {
    consume: consumeRateLimit,
    getConfig: parseRateLimitConfig,
};

export function createIpRateLimitMiddleware(
    scope: IpRateLimitScope,
    dependencies: RateLimitDependencies =
        defaultDependencies,
): RequestHandler {
    return async (req, res, next): Promise<void> => {
        let result;

        try {
            const config = dependencies.getConfig();

            const subjectHash =
                createRequestIpRateLimitKey(req);

            result = await dependencies.consume(
                AppDataSource.manager,
                scope,
                subjectHash,
                config.policies[scope],
            );
        } catch {
            getRequestLogger().error(
                {
                    event: "rate_limit.unavailable",
                    scope,
                },
                "Rate limit unavailable",
            );

            res.setHeader("Cache-Control", "no-store");

            next(createRateLimitUnavailableError());
            return;
        }

        try {
            if (!result.allowed) {
                getRequestLogger().warn(
                    {
                        event: "rate_limit.exceeded",
                        scope,
                    },
                    "Rate limit exceeded",
                );
            }

            enforceRateLimitResult(res, result);
        } catch (error) {
            next(error);
            return;
        }

        next();
    };
}

const dedicatedAuthPaths: ReadonlySet<string> = new Set([
    "/auth/signup",
    "/auth/login",
    "/auth/refresh",
    "/auth/logout",
]);

export function createGeneralRateLimitMiddleware(
    dependencies: RateLimitDependencies =
        defaultDependencies,
): RequestHandler {
    return async (req, res, next): Promise<void> => {
        if (req.method === "OPTIONS") {
            next();
            return;
        }

        const pathname = req.path.toLowerCase();

        const normalizedPath = pathname.endsWith("/")
            ? pathname.slice(0, -1)
            : pathname;

        if (
            req.method === "POST" &&
            dedicatedAuthPaths.has(normalizedPath)
        ) {
            next();
            return;
        }

        let scope: RateLimitScope = "PUBLIC";
        let result;

        try {
            const authorization = req.headers.authorization;
            let userId: number | undefined;

            if (
                typeof authorization === "string" &&
                authorization.length <= 4103
            ) {
                const match = /^Bearer ([^\s]+)$/i.exec(
                    authorization,
                );

                const token = match?.[1];

                if (token) {
                    try {
                        const claims = verifyAccessToken(token);

                        if (
                            Number.isSafeInteger(claims.userId) &&
                            claims.userId > 0
                        ) {
                            userId = claims.userId;
                        }
                    } catch {
                        // Invalid credentials remain IP limited.
                    }
                }
            }

            let subjectHash: string;

            if (userId !== undefined) {
                scope = "AUTHENTICATED";
                subjectHash = createUserRateLimitKey(userId);
            } else {
                subjectHash = createRequestIpRateLimitKey(req);
            }

            const config = dependencies.getConfig();

            result = await dependencies.consume(
                AppDataSource.manager,
                scope,
                subjectHash,
                config.policies[scope],
            );
        } catch {
            getRequestLogger().error(
                {
                    event: "rate_limit.unavailable",
                    scope,
                },
                "Rate limit unavailable",
            );

            res.setHeader("Cache-Control", "no-store");

            next(createRateLimitUnavailableError());
            return;
        }

        try {
            if (!result.allowed) {
                getRequestLogger().warn(
                    {
                        event: "rate_limit.exceeded",
                        scope,
                    },
                    "Rate limit exceeded",
                );
            }

            enforceRateLimitResult(res, result);
        } catch (error) {
            next(error);
            return;
        }

        next();
    };
}
