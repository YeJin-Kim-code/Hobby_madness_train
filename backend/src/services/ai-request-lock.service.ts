import { randomUUID } from "node:crypto";

import type {
    DataSource,
    EntityManager,
} from "typeorm";

import {
    AI_REQUEST_LOCK_POLICY,
} from "../config/ai-execution-policy.config";

export interface AiRequestLease {
    readonly key: string;
    readonly ownerToken: string;
}

function validateId(id: number): void {
    if (
        !Number.isSafeInteger(id) ||
        id < 1 ||
        id > 2_147_483_647
    ) {
        throw new RangeError(
            "Invalid AI lock target ID.",
        );
    }
}

export function buildAiUserLockKey(
    userId: number,
): string {
    validateId(userId);

    return `user:${userId}`;
}

export function buildAiSummaryLockKey(
    postId: number,
): string {
    validateId(postId);

    return `summary:${postId}`;
}

function validateKey(key: string): void {
    if (
        typeof key !== "string" ||
        !/^(user|summary):[1-9]\d{0,9}$/.test(key)
    ) {
        throw new RangeError(
            "Invalid AI lock key.",
        );
    }

    validateId(Number(key.split(":")[1]));
}

function validateLease(
    lease: AiRequestLease,
): void {
    validateKey(lease.key);

    if (
        typeof lease.ownerToken !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
            lease.ownerToken,
        )
    ) {
        throw new RangeError(
            "Invalid AI lock owner token.",
        );
    }
}

function getAffectedRows(
    result: unknown,
): number {
    if (
        typeof result !== "object" ||
        result === null ||
        !("affectedRows" in result) ||
        typeof result.affectedRows !== "number" ||
        !Number.isSafeInteger(result.affectedRows) ||
        result.affectedRows < 0
    ) {
        throw new Error(
            "Invalid AI lock query result.",
        );
    }

    return result.affectedRows;
}

function hasMatchingRow(
    result: unknown,
): boolean {
    if (
        !Array.isArray(result) ||
        result.length > 1
    ) {
        throw new Error(
            "Invalid AI lock ownership result.",
        );
    }

    if (result.length === 0) {
        return false;
    }

    const row: unknown = result[0];

    if (
        typeof row !== "object" ||
        row === null ||
        !("owned" in row) ||
        (row.owned !== 1 && row.owned !== "1")
    ) {
        throw new Error(
            "Invalid AI lock ownership row.",
        );
    }

    return true;
}

export class AiRequestLockService {
    constructor(
        private readonly dataSource: DataSource,
    ) {}

    async tryAcquire(
        key: string,
    ): Promise<AiRequestLease | null> {
        validateKey(key);

        const ownerToken = randomUUID();

        const leaseDurationUs =
            AI_REQUEST_LOCK_POLICY.leaseDurationMs
            * 1000;

        return this.dataSource.transaction(
            async (manager) => {
                await manager.query(
                    `
                    INSERT INTO ai_request_locks
                        (
                            lock_key,
                            owner_token,
                            acquired_at,
                            expires_at
                        )
                    VALUES (
                        ?,
                        ?,
                        UTC_TIMESTAMP(3),
                        TIMESTAMPADD(
                            MICROSECOND,
                            ?,
                            UTC_TIMESTAMP(3)
                        )
                    )
                    ON DUPLICATE KEY UPDATE
                        lock_key = lock_key
                    `,
                    [
                        key,
                        ownerToken,
                        leaseDurationUs,
                    ],
                );

                await manager.query(
                    `
                    UPDATE ai_request_locks
                    SET owner_token = ?,
                        acquired_at = UTC_TIMESTAMP(3),
                        expires_at = TIMESTAMPADD(
                            MICROSECOND,
                            ?,
                            UTC_TIMESTAMP(3)
                        )
                    WHERE lock_key = ?
                      AND expires_at <= UTC_TIMESTAMP(3)
                    `,
                    [
                        ownerToken,
                        leaseDurationUs,
                        key,
                    ],
                );

                const lease = Object.freeze({
                    key,
                    ownerToken,
                });

                const owned = await this.verifyOwnership(
                    manager,
                    lease,
                );

                return owned ? lease : null;
            },
        );
    }

    async verifyOwnership(
        manager: EntityManager,
        lease: AiRequestLease,
    ): Promise<boolean> {
        validateLease(lease);

        const result: unknown = await manager.query(
            `
            SELECT 1 AS owned
            FROM ai_request_locks
            WHERE lock_key = ?
              AND owner_token = ?
              AND expires_at > UTC_TIMESTAMP(3)
            FOR UPDATE
            `,
            [
                lease.key,
                lease.ownerToken,
            ],
        );

        return hasMatchingRow(result);
    }

    async release(
        lease: AiRequestLease,
    ): Promise<boolean> {
        validateLease(lease);

        const result: unknown =
            await this.dataSource.query(
                `
                DELETE FROM ai_request_locks
                WHERE lock_key = ?
                  AND owner_token = ?
                `,
                [
                    lease.key,
                    lease.ownerToken,
                ],
            );

        const affected = getAffectedRows(result);

        if (affected > 1) {
            throw new Error(
                "Unexpected AI lock release result.",
            );
        }

        return affected === 1;
    }
}