import { AsyncLocalStorage } from "node:async_hooks";
import type { Logger } from "pino";
import { logger } from "./logger";

export interface RequestContext {
    readonly requestId: string;
    readonly logger: Logger;
}

const storage =
    new AsyncLocalStorage<Readonly<RequestContext>>();

export function runWithRequestContext<T>(
    context: RequestContext,
    callback: () => T,
): T {
    return storage.run(
        Object.freeze({
            requestId: context.requestId,
            logger: context.logger,
        }),
        callback,
    );
}

export function getRequestContext():
    Readonly<RequestContext> | undefined {
    return storage.getStore();
}

export function getRequestId():
    string | undefined {
    return storage.getStore()?.requestId;
}

export function getRequestLogger(): Logger {
    return storage.getStore()?.logger ?? logger;
}
