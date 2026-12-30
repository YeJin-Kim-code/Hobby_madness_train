import { logger } from "./logger";
import { serializeError } from "./error-serializer";

let installed = false;
let terminating = false;

function terminate(
    event: string,
    error: unknown,
): never {
    if (terminating) {
        process.exit(1);
    }

    terminating = true;

    try {
        const safeError = serializeError(error);

        logger.fatal(
            {
                event,
                errorType: safeError.type,
                errorCode: safeError.code,
                exitCode: 1,
            },
            "Fatal process error",
        );

        logger.flush();
    } catch {
        // Never prevent termination because logging failed.
    }

    process.exit(1);
}

export function installFatalProcessHandlers(): void {
    if (installed) return;

    installed = true;

    process.on("unhandledRejection", reason => {
        terminate("process.unhandled_rejection", reason);
    });

    process.on("uncaughtException", error => {
        terminate("process.uncaught_exception", error);
    });
}
