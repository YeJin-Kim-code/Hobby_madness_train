import type {
    Request,
    Response,
    NextFunction,
    RequestHandler,
} from "express";

import type { Logger } from "pino";
import { logger } from "../utils/logger";

const allowedMethods = new Set([
    "GET",
    "HEAD",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
    "CONNECT",
    "TRACE",
]);

function safeMethod(method: string): string {
    return allowedMethods.has(method)
        ? method
        : "OTHER";
}

export function resolveHttpLogLevel(
    statusCode: number,
): "info" | "warn" | "error" {
    if (
        !Number.isInteger(statusCode) ||
        statusCode < 100 ||
        statusCode > 599
    ) {
        return "warn";
    }

    if (statusCode >= 500) {
        return "error";
    }

    if (statusCode >= 400) {
        return "warn";
    }

    return "info";
}

export function createHttpLoggerMiddleware(
    instance: Logger = logger,
): RequestHandler {
    return function httpLogger(
        req: Request,
        res: Response,
        next: NextFunction,
    ): void {
        const requestLogger = req.logger ?? (
            req.requestId
                ? instance.child({
                    requestId: req.requestId,
                })
                : instance
        );

        const startedAt = process.hrtime.bigint();
        const method = safeMethod(req.method);

        function elapsedMs(): number {
            const elapsed =
                process.hrtime.bigint() - startedAt;

            return Math.max(
                0,
                Math.round(Number(elapsed) / 1000) / 1000,
            );
        }

        let completed = false;

        requestLogger.info(
            {
                event: "http.request.started",
                method,
            },
            "HTTP request started",
        );

        function cleanup(): void {
            res.removeListener("finish", onFinish);
            res.removeListener("close", onClose);
        }

        function onFinish(): void {
            if (completed) {
                return;
            }

            completed = true;
            cleanup();

            const level =
                resolveHttpLogLevel(res.statusCode);

            requestLogger[level](
                {
                    event: "http.request.completed",
                    method,
                    statusCode: res.statusCode,
                    durationMs: elapsedMs(),
                },
                "HTTP request completed",
            );
        }

        function onClose(): void {
            if (completed) {
                return;
            }

            completed = true;
            cleanup();

            requestLogger.warn(
                {
                    event: "http.request.aborted",
                    method,
                    durationMs: elapsedMs(),
                },
                "HTTP request aborted",
            );
        }

        res.once("finish", onFinish);
        res.once("close", onClose);

        next();
    };
}

export const httpLoggerMiddleware =
    createHttpLoggerMiddleware();
