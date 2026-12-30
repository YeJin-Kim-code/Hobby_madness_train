import { runWithRequestContext } from "../utils/request-context";
import { logger } from "../utils/logger";
import type {
    Request,
    Response,
    NextFunction,
} from "express";

import {
    resolveRequestId,
    REQUEST_ID_HEADER,
} from "../utils/request-id.util";

export function requestIdMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
): void {
    req.requestId = resolveRequestId(
        req.headers[REQUEST_ID_HEADER.toLowerCase()],
    );

    res.setHeader(
        REQUEST_ID_HEADER,
        req.requestId,
    );

    req.logger = logger.child({
        requestId: req.requestId,
    });

    runWithRequestContext(
        {
            requestId: req.requestId,
            logger: req.logger,
        },
        () => next(),
    );
}
