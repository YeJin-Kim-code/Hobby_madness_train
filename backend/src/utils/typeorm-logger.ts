import { getRequestContext } from "./request-context";
import { serializeError as serializeDbError } from "./error-serializer";
import type {
    Logger as TypeOrmLogger,
    QueryRunner,
} from "typeorm";

import type { Logger } from "pino";
import { logger } from "./logger";

export class SafeTypeOrmLogger implements TypeOrmLogger {
    private readonly instance: Logger;

    constructor(instance: Logger = logger) {
        this.instance = instance;
    }

    logQuery(
        _query: string,
        _parameters?: any[],
        _queryRunner?: QueryRunner,
    ): void {
        // Raw SQL and parameters must never be logged.
    }

    logQueryError(
        error: string | Error,
        _query: string,
        _parameters?: any[],
        _queryRunner?: QueryRunner,
    ): void {
        const safeError = serializeDbError(error);
        const context = getRequestContext();

        const activeLogger =
            context?.logger ?? this.instance;

        activeLogger.error(
            {
                event: "db.query.failed",
                errorType: safeError.type,
                errorCode: safeError.code,
            },
            "Database query failed",
        );
    }

    logQuerySlow(
        time: number,
        _query: string,
        _parameters?: any[],
        _queryRunner?: QueryRunner,
    ): void {
        const durationMs =
            Number.isFinite(time) && time >= 0
                ? time
                : 0;

        this.instance.warn(
            {
                event: "db.query.slow",
                durationMs,
            },
            "Slow database query",
        );
    }

    logSchemaBuild(
        _message: string,
        _queryRunner?: QueryRunner,
    ): void {
        // Schema messages may contain SQL.
    }

    logMigration(
        _message: string,
        _queryRunner?: QueryRunner,
    ): void {
        // Migration messages may contain SQL.
    }

    log(
        level: "log" | "info" | "warn",
        _message: any,
        _queryRunner?: QueryRunner,
    ): void {
        if (level === "warn") {
            this.instance.warn(
                {
                    event: "db.driver.warning",
                },
                "Database driver warning",
            );
        }
    }
}
