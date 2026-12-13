import type { DataSource } from "typeorm";

import {
    AI_DAILY_LIMITS,
    AI_GLOBAL_DAILY_LIMIT,
} from "../config/ai-execution-policy.config";

import {
    getAiUsageDate,
} from "../utils/ai-usage-date.util";

import type {
    AiOperation,
} from "./ai-provider.types";

export type AiQuotaReservation =
    | {
        readonly reserved: true;
        readonly usageDate: string;
    }
    | {
        readonly reserved: false;
        readonly reason:
            | "USER_DAILY_LIMIT"
            | "GLOBAL_DAILY_LIMIT";
    };

type AiQuotaRejectionReason =
    | "USER_DAILY_LIMIT"
    | "GLOBAL_DAILY_LIMIT";

class AiQuotaRejectedError extends Error {
    constructor(
        readonly reason: AiQuotaRejectionReason,
    ) {
        super(reason);
        this.name = "AiQuotaRejectedError";
    }
}

function getAffectedRows(result: unknown): number {
    if (
        typeof result !== "object" ||
        result === null ||
        !("affectedRows" in result) ||
        typeof result.affectedRows !== "number" ||
        !Number.isSafeInteger(result.affectedRows) ||
        result.affectedRows < 0
    ) {
        throw new Error(
            "Invalid AI quota update result.",
        );
    }

    return result.affectedRows;
}

function readDatabaseTime(result: unknown): Date {
    if (!Array.isArray(result) || result.length !== 1) {
        throw new Error(
            "Invalid AI quota database time result.",
        );
    }

    const value: unknown = result[0]?.epoch_ms;

    if (
        typeof value !== "string" &&
        typeof value !== "number"
    ) {
        throw new Error(
            "Invalid AI quota database timestamp.",
        );
    }

    if (
        typeof value === "string" &&
        !/^\d+$/.test(value)
    ) {
        throw new Error(
            "Invalid AI quota database timestamp.",
        );
    }

    const epochMs = Number(value);

    if (
        !Number.isSafeInteger(epochMs) ||
        epochMs <= 0
    ) {
        throw new Error(
            "Invalid AI quota database timestamp.",
        );
    }

    const now = new Date(epochMs);

    if (!Number.isFinite(now.getTime())) {
        throw new Error(
            "Invalid AI quota database date.",
        );
    }

    return now;
}

export class AiDailyQuotaService {
    constructor(
        private readonly dataSource: DataSource,
    ) {}

    async reserve(
        userId: number,
        operation: AiOperation,
    ): Promise<AiQuotaReservation> {
        if (
            !Number.isSafeInteger(userId) ||
            userId < 1 ||
            userId > 2_147_483_647
        ) {
            throw new RangeError(
                "Invalid AI quota user ID.",
            );
        }

        if (
            operation !== "POST_SUMMARY" &&
            operation !== "HOBBY_ANALYSIS"
        ) {
            throw new RangeError(
                "Invalid AI quota operation.",
            );
        }

        const userLimit = AI_DAILY_LIMITS[operation];

        try {
            return await this.dataSource.transaction(
                async (manager): Promise<AiQuotaReservation> => {
                    const timeResult = await manager.query(
                        `
                        SELECT CAST(
                            FLOOR(
                                UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))
                                * 1000
                            ) AS UNSIGNED
                        ) AS epoch_ms
                        `,
                    );

                    const usageDate = getAiUsageDate(
                        readDatabaseTime(timeResult),
                    );

                    await manager.query(
                        `
                        INSERT INTO ai_global_daily_usage
                            (usage_date, request_count)
                        VALUES (?, 0)
                        ON DUPLICATE KEY UPDATE
                            request_count = request_count
                        `,
                        [usageDate],
                    );

                    const globalResult = await manager.query(
                        `
                        UPDATE ai_global_daily_usage
                        SET request_count = request_count + 1
                        WHERE usage_date = ?
                          AND request_count < ?
                        `,
                        [
                            usageDate,
                            AI_GLOBAL_DAILY_LIMIT,
                        ],
                    );

                    const globalAffected =
                        getAffectedRows(globalResult);

                    if (globalAffected === 0) {
                        throw new AiQuotaRejectedError(
                            "GLOBAL_DAILY_LIMIT",
                        );
                    }

                    if (globalAffected !== 1) {
                        throw new Error(
                            "Unexpected global quota update.",
                        );
                    }

                    await manager.query(
                        `
                        INSERT INTO ai_user_daily_usage
                            (
                                user_id,
                                usage_date,
                                operation,
                                request_count
                            )
                        VALUES (?, ?, ?, 0)
                        ON DUPLICATE KEY UPDATE
                            request_count = request_count
                        `,
                        [
                            userId,
                            usageDate,
                            operation,
                        ],
                    );

                    const userResult = await manager.query(
                        `
                        UPDATE ai_user_daily_usage
                        SET request_count = request_count + 1
                        WHERE user_id = ?
                          AND usage_date = ?
                          AND operation = ?
                          AND request_count < ?
                        `,
                        [
                            userId,
                            usageDate,
                            operation,
                            userLimit,
                        ],
                    );

                    const userAffected =
                        getAffectedRows(userResult);

                    if (userAffected === 0) {
                        throw new AiQuotaRejectedError(
                            "USER_DAILY_LIMIT",
                        );
                    }

                    if (userAffected !== 1) {
                        throw new Error(
                            "Unexpected user quota update.",
                        );
                    }

                    return {
                        reserved: true,
                        usageDate,
                    };
                },
            );
        } catch (error) {
            if (error instanceof AiQuotaRejectedError) {
                return {
                    reserved: false,
                    reason: error.reason,
                };
            }

            throw error;
        }
    }
}