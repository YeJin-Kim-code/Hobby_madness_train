import { getRequestLogger } from "../utils/request-context";
import { logger } from "../utils/logger";
import { serializeIdempotencyResponse } from "../utils/idempotency-response";
import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import { randomUUID } from "node:crypto";
import type { EntityManager } from "typeorm";

import { idempotencyConfig } from "../config/idempotency.config";
import { IdempotencyStatus } from "../entities/idempotency-status.enum";
import type { IdempotencyScope } from "../utils/idempotency-scope";
import { validateIdempotencyKey } from "../utils/idempotency-key";
import { createIdempotencyScope } from "../utils/idempotency-scope";

export interface RegisterIdempotencyRequest {
    scope: Readonly<IdempotencyScope>;
    key: string;
    fingerprint: string;
}

export type RegisterIdempotencyResult =
    | {
        kind: "REGISTERED";
        ownerToken: string;
    }
    | {
        kind: "DUPLICATE";
    };

function isDuplicateEntry(error: unknown): boolean {
    if (typeof error !== "object" || error === null) {
        return false;
    }

    const candidate = error as {
        code?: unknown;
        driverError?: {
            code?: unknown;
        };
    };

    return (
        candidate.code === "ER_DUP_ENTRY" ||
        candidate.driverError?.code === "ER_DUP_ENTRY"
    );
}

export async function registerIdempotencyRequest(
    manager: EntityManager,
    input: RegisterIdempotencyRequest,
): Promise<RegisterIdempotencyResult> {
    const scope = createIdempotencyScope(
        input.scope.userId,
        input.scope.apiScope,
    );

    const key = validateIdempotencyKey(input.key);

    if (!/^[0-9a-f]{64}$/.test(input.fingerprint) ||
        input.fingerprint.length !== 64) {
        throw new Error("Invalid request fingerprint.");
    }

    const ownerToken = randomUUID();

    const leaseMicroseconds =
        idempotencyConfig.leaseMs * 1000;

    try {
        await manager.query(
            `
            INSERT INTO idempotency_records (
                user_id,
                api_scope,
                idempotency_key,
                request_fingerprint,
                status,
                owner_token,
                lease_expires_at,
                created_at,
                updated_at,
                expires_at
            )
            VALUES (
                ?, ?, ?, ?, ?, ?,
                TIMESTAMPADD(
                    MICROSECOND, ?, UTC_TIMESTAMP(3)
                ),
                UTC_TIMESTAMP(3),
                UTC_TIMESTAMP(3),
                TIMESTAMPADD(
                    HOUR, ?, UTC_TIMESTAMP(3)
                )
            )
            `,
            [
                scope.userId,
                scope.apiScope,
                key,
                input.fingerprint,
                IdempotencyStatus.PROCESSING,
                ownerToken,
                leaseMicroseconds,
                idempotencyConfig.ttlHours,
            ],
        );

        return {
            kind: "REGISTERED",
            ownerToken,
        };
    } catch (error: unknown) {
        if (isDuplicateEntry(error)) {
            return {
                kind: "DUPLICATE",
            };
        }

        throw error;
    }
}

export interface IdempotencyLookupRecord {
    id: string;
    fingerprint: string;
    status: IdempotencyStatus;
    leaseExpired: boolean;
    expired: boolean;
}

export type IdempotencyLookupResult =
    | {
        kind: "NOT_FOUND";
    }
    | {
        kind:
            | "PROCESSING"
            | "LEASE_EXPIRED"
            | "COMPLETED"
            | "FAILED"
            | "EXPIRED";
        record: IdempotencyLookupRecord;
    };

function parseDatabaseFlag(value: unknown): boolean {
    if (value === 1 || value === "1" || value === true) {
        return true;
    }

    if (value === 0 || value === "0" || value === false) {
        return false;
    }

    throw new Error("Invalid database boolean flag.");
}

export async function findIdempotencyRequest(
    manager: EntityManager,
    scope: Readonly<IdempotencyScope>,
    key: string,
): Promise<IdempotencyLookupResult> {
    const validatedScope = createIdempotencyScope(
        scope.userId,
        scope.apiScope,
    );

    const validatedKey = validateIdempotencyKey(key);

    const rows = await manager.query(
        `
        SELECT
            CAST(id AS CHAR) AS id,
            request_fingerprint AS fingerprint,
            status,
            CASE
                WHEN lease_expires_at IS NULL
                    OR lease_expires_at <= UTC_TIMESTAMP(3)
                THEN 1
                ELSE 0
            END AS leaseExpired,
            CASE
                WHEN expires_at <= UTC_TIMESTAMP(3)
                THEN 1
                ELSE 0
            END AS expired
        FROM idempotency_records
        WHERE user_id = ?
          AND api_scope = ?
          AND idempotency_key = ?
        LIMIT 1
        `,
        [
            validatedScope.userId,
            validatedScope.apiScope,
            validatedKey,
        ],
    );

    if (rows.length === 0) {
        return { kind: "NOT_FOUND" };
    }

    const row = rows[0];

    if (
        typeof row.id !== "string" ||
        !/^[1-9][0-9]*$/.test(row.id) ||
        typeof row.fingerprint !== "string" ||
        !/^[0-9a-f]{64}$/.test(row.fingerprint) ||
        row.fingerprint.length !== 64 ||
        !Object.values(IdempotencyStatus).includes(row.status)
    ) {
        throw new Error("Invalid idempotency database record.");
    }

    const record: IdempotencyLookupRecord = {
        id: row.id,
        fingerprint: row.fingerprint,
        status: row.status,
        leaseExpired: parseDatabaseFlag(row.leaseExpired),
        expired: parseDatabaseFlag(row.expired),
    };

    if (record.status === IdempotencyStatus.PROCESSING) {
        return {
            kind: record.leaseExpired
                ? "LEASE_EXPIRED"
                : "PROCESSING",
            record,
        };
    }

    if (record.expired) {
        return { kind: "EXPIRED", record };
    }

    if (record.status === IdempotencyStatus.COMPLETED) {
        return { kind: "COMPLETED", record };
    }

    return { kind: "FAILED", record };
}

export function assertMatchingFingerprint(
    record: IdempotencyLookupRecord,
    incomingFingerprint: string,
): void {
    if (
        typeof incomingFingerprint !== "string" ||
        incomingFingerprint.length !== 64 ||
        !/^[0-9a-f]{64}$/.test(incomingFingerprint)
    ) {
        throw new AppError(
            500,
            ErrorCode.INTERNAL_SERVER_ERROR,
            "Invalid request fingerprint.",
        );
    }

    if (record.fingerprint !== incomingFingerprint) {
        throw new AppError(
            409,
            ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH,
            "Idempotency-Key was already used with different request data.",
        );
    }
}

export function assertDuplicateRequestCanProceed(
    lookup: IdempotencyLookupResult,
    incomingFingerprint: string,
): void {
    if (lookup.kind === "NOT_FOUND") {
        return;
    }

    assertMatchingFingerprint(
        lookup.record,
        incomingFingerprint,
    );

    if (lookup.kind === "PROCESSING") {
        throw new AppError(
            409,
            ErrorCode.IDEMPOTENCY_IN_PROGRESS,
            "An identical request is already being processed.",
        );
    }
}

export interface IdempotencyStoredResponse {
    statusCode: number;
    body: unknown;
}

export async function readCompletedIdempotencyResponse(
    manager: EntityManager,
    input: RegisterIdempotencyRequest,
): Promise<IdempotencyStoredResponse | null> {
    const scope = createIdempotencyScope(
        input.scope.userId,
        input.scope.apiScope,
    );

    const key = validateIdempotencyKey(input.key);

    if (
        typeof input.fingerprint !== "string" ||
        input.fingerprint.length !== 64 ||
        !/^[0-9a-f]{64}$/.test(input.fingerprint)
    ) {
        throw new AppError(
            500,
            ErrorCode.INTERNAL_SERVER_ERROR,
            "Invalid request fingerprint.",
        );
    }

    const rows = await manager.query(
        `
        SELECT
            response_status_code AS statusCode,
            CAST(response_body AS CHAR) AS bodyJson
        FROM idempotency_records
        WHERE user_id = ?
          AND api_scope = ?
          AND idempotency_key = ?
          AND request_fingerprint = ?
          AND status = ?
          AND expires_at > UTC_TIMESTAMP(3)
        LIMIT 1
        `,
        [
            scope.userId,
            scope.apiScope,
            key,
            input.fingerprint,
            IdempotencyStatus.COMPLETED,
        ],
    );

    if (rows.length === 0) {
        return null;
    }

    const row = rows[0];

    const statusCode = Number(row.statusCode);

    if (
        !Number.isInteger(statusCode) ||
        statusCode < 200 ||
        statusCode > 299
    ) {
        throw new Error(
            "Invalid stored response status.",
        );
    }

    if (typeof row.bodyJson !== "string") {
        throw new Error(
            "Missing stored response body.",
        );
    }


    let body: unknown;

    try {
        body = JSON.parse(row.bodyJson);
    } catch {
        throw new Error(
            "Invalid stored response JSON.",
        );
    }

    serializeIdempotencyResponse(body);

    return {
        statusCode,
        body,
    };
}

export interface OwnedIdempotencyRequest
    extends RegisterIdempotencyRequest {
    ownerToken: string;
}

export type IdempotencyOperation = (
    manager: EntityManager,
) => Promise<IdempotencyStoredResponse>;

function ownershipLost(): never {
    throw new AppError(
        409,
        ErrorCode.IDEMPOTENCY_OWNERSHIP_LOST,
        "Request processing ownership was lost.",
    );
}


/**
 * Retry the entire owned transaction after a MySQL deadlock.
 * Never retry an individual statement from a rolled-back transaction.
 */
async function retryOwnedTransactionOnDeadlock<T>(
    operation: () => Promise<T>,
): Promise<T> {
    const maxAttempts = 5;

    for (let attempt = 1; ; attempt++) {
        try {
            return await operation();
        } catch (error: unknown) {
            const outer =
                typeof error === "object" && error !== null
                    ? error as Record<string, unknown>
                    : null;

            const nested = outer?.driverError;

            const driver =
                typeof nested === "object" && nested !== null
                    ? nested as Record<string, unknown>
                    : outer;

            const isDeadlock =
                driver?.code === "ER_LOCK_DEADLOCK" ||
                driver?.errno === 1213;

            if (!isDeadlock || attempt >= maxAttempts) {
                throw error;
            }

            const backoffMs =
                Math.min(25 * (2 ** (attempt - 1)), 200);

            const jitterMs =
                Math.floor(Math.random() * 25);

            await new Promise<void>((resolve) => {
                setTimeout(resolve, backoffMs + jitterMs);
            });
        }
    }
}

export async function executeOwnedIdempotencyRequest(
    manager: EntityManager,
    input: OwnedIdempotencyRequest,
    operation: IdempotencyOperation,
): Promise<IdempotencyStoredResponse> {
    const scope = createIdempotencyScope(
        input.scope.userId,
        input.scope.apiScope,
    );

    const key = validateIdempotencyKey(input.key);
    const ownerToken = validateIdempotencyKey(
        input.ownerToken,
    );

    if (
        typeof input.fingerprint !== "string" ||
        input.fingerprint.length !== 64 ||
        !/^[0-9a-f]{64}$/.test(input.fingerprint)
    ) {
        throw new Error("Invalid request fingerprint.");
    }

    if (manager.queryRunner?.isTransactionActive) {
        throw new Error(
            "An independent transaction is required.",
        );
    }

    return retryOwnedTransactionOnDeadlock(() => manager.transaction(async (tx) => {
        const rows = await tx.query(
            `
            SELECT CAST(id AS CHAR) AS id
            FROM idempotency_records
            WHERE user_id = ?
              AND api_scope = ?
              AND idempotency_key = ?
              AND request_fingerprint = ?
              AND status = ?
              AND owner_token = ?
              AND lease_expires_at > UTC_TIMESTAMP(3)
            FOR UPDATE
            `,
            [
                scope.userId,
                scope.apiScope,
                key,
                input.fingerprint,
                IdempotencyStatus.PROCESSING,
                ownerToken,
            ],
        );

        if (rows.length !== 1) {
            return ownershipLost();
        }

        const id = rows[0].id;

        if (
            typeof id !== "string" ||
            !/^[1-9][0-9]*$/.test(id)
        ) {
            throw new Error("Invalid idempotency record ID.");
        }

        const response = await operation(tx);

        if (
            !Number.isInteger(response.statusCode) ||
            response.statusCode < 200 ||
            response.statusCode > 299
        ) {
            throw new Error(
                "Only successful responses can be stored.",
            );
        }

        const bodyJson = serializeIdempotencyResponse(
            response.body,
        );

        const result = await tx.query(
            `
            UPDATE idempotency_records
            SET
                status = ?,
                response_status_code = ?,
                response_body = ?,
                owner_token = NULL,
                lease_expires_at = NULL,
                updated_at = UTC_TIMESTAMP(3),
                expires_at = TIMESTAMPADD(
                    HOUR, ?, UTC_TIMESTAMP(3)
                )
            WHERE id = ?
              AND status = ?
              AND owner_token = ?
            `,
            [
                IdempotencyStatus.COMPLETED,
                response.statusCode,
                bodyJson,
                idempotencyConfig.ttlHours,
                id,
                IdempotencyStatus.PROCESSING,
                ownerToken,
            ],
        );

        if (
            result.affectedRows !== 1 &&
            result.affectedRows !== "1"
        ) {
            return ownershipLost();
        }

        return {
            statusCode: response.statusCode,
            body: JSON.parse(bodyJson),
        };
    }));
}

export async function markIdempotencyRequestFailed(
    manager: EntityManager,
    input: OwnedIdempotencyRequest,
): Promise<boolean> {
    const scope = createIdempotencyScope(
        input.scope.userId,
        input.scope.apiScope,
    );

    const key = validateIdempotencyKey(input.key);
    const ownerToken = validateIdempotencyKey(
        input.ownerToken,
    );

    if (
        typeof input.fingerprint !== "string" ||
        input.fingerprint.length !== 64 ||
        !/^[0-9a-f]{64}$/.test(input.fingerprint)
    ) {
        throw new Error("Invalid request fingerprint.");
    }

    if (manager.queryRunner?.isTransactionActive) {
        throw new Error(
            "Failure recovery requires an independent connection.",
        );
    }

    const result = await manager.query(
        `
        UPDATE idempotency_records
        SET
            status = ?,
            response_status_code = NULL,
            response_body = NULL,
            owner_token = NULL,
            lease_expires_at = NULL,
            updated_at = UTC_TIMESTAMP(3)
        WHERE user_id = ?
          AND api_scope = ?
          AND idempotency_key = ?
          AND request_fingerprint = ?
          AND status = ?
          AND owner_token = ?
        `,
        [
            IdempotencyStatus.FAILED,
            scope.userId,
            scope.apiScope,
            key,
            input.fingerprint,
            IdempotencyStatus.PROCESSING,
            ownerToken,
        ],
    );

    if (
        result.affectedRows === 1 ||
        result.affectedRows === "1"
    ) {
        return true;
    }

    if (
        result.affectedRows === 0 ||
        result.affectedRows === "0"
    ) {
        return false;
    }

    throw new Error(
        "Unexpected failure recovery update result.",
    );
}

export async function executeIdempotencyWithRecovery(
    manager: EntityManager,
    input: OwnedIdempotencyRequest,
    operation: IdempotencyOperation,
): Promise<IdempotencyStoredResponse> {
    if (manager.queryRunner) {
        throw new Error(
            "Recovery requires a non-transactional manager.",
        );
    }

    try {
        return await executeOwnedIdempotencyRequest(
            manager,
            input,
            operation,
        );
    } catch (originalError: unknown) {
        try {
            const markedFailed =
                await markIdempotencyRequestFailed(
                    manager,
                    input,
                );

            if (!markedFailed) {
                const completed =
                    await readCompletedIdempotencyResponse(
                        manager,
                        input,
                    );

                if (completed !== null) {
                    try {
                        const scope = createIdempotencyScope(
                            input.scope.userId,
                            input.scope.apiScope,
                        );

                        getRequestLogger().info(
                            {
                                event: "idempotency.response.recovered",
                                userId: scope.userId,
                                apiScope: scope.apiScope,
                                statusCode: completed.statusCode,
                            },
                            "Committed idempotent response recovered",
                        );
                    } catch {
                        // Preserve recovery behavior.
                    }

                    return completed;
                }
            }
        } catch {
            logger.error({ event: "idempotency.operation.failed", err: (["[Idempotency] Failure recovery unavailable."] as unknown[]).find(value => value instanceof Error) ?? { name: "UnknownError" } }, "Idempotency operation failed");
        }

        throw originalError;
    }
}

export type ReacquireIdempotencyResult =
    | {
        kind: "ACQUIRED";
        ownerToken: string;
    }
    | {
        kind: "NOT_ACQUIRED";
    };

export async function reacquireIdempotencyRequest(
    manager: EntityManager,
    input: RegisterIdempotencyRequest,
): Promise<ReacquireIdempotencyResult> {
    const scope = createIdempotencyScope(
        input.scope.userId,
        input.scope.apiScope,
    );

    const key = validateIdempotencyKey(input.key);

    if (
        typeof input.fingerprint !== "string" ||
        input.fingerprint.length !== 64 ||
        !/^[0-9a-f]{64}$/.test(input.fingerprint)
    ) {
        throw new AppError(
            500,
            ErrorCode.INTERNAL_SERVER_ERROR,
            "Invalid request fingerprint.",
        );
    }

    if (manager.queryRunner) {
        throw new Error(
            "Reacquisition requires a non-transactional manager.",
        );
    }

    const ownerToken = randomUUID();

    const result = await manager.query(
        `
        UPDATE idempotency_records
        SET
            status = ?,
            owner_token = ?,
            lease_expires_at = TIMESTAMPADD(
                MICROSECOND, ?, UTC_TIMESTAMP(3)
            ),
            response_status_code = NULL,
            response_body = NULL,
            updated_at = UTC_TIMESTAMP(3),
            expires_at = TIMESTAMPADD(
                HOUR, ?, UTC_TIMESTAMP(3)
            )
        WHERE user_id = ?
          AND api_scope = ?
          AND idempotency_key = ?
          AND request_fingerprint = ?
          AND (
              (
                  status = ?
                  AND expires_at > UTC_TIMESTAMP(3)
              )
              OR (
                  status = ?
                  AND (
                      lease_expires_at IS NULL
                      OR lease_expires_at <= UTC_TIMESTAMP(3)
                  )
              )
          )
        `,
        [
            IdempotencyStatus.PROCESSING,
            ownerToken,
            idempotencyConfig.leaseMs * 1000,
            idempotencyConfig.ttlHours,
            scope.userId,
            scope.apiScope,
            key,
            input.fingerprint,
            IdempotencyStatus.FAILED,
            IdempotencyStatus.PROCESSING,
        ],
    );

    if (
        result.affectedRows === 1 ||
        result.affectedRows === "1"
    ) {
        return {
            kind: "ACQUIRED",
            ownerToken,
        };
    }

    if (
        result.affectedRows === 0 ||
        result.affectedRows === "0"
    ) {
        return {
            kind: "NOT_ACQUIRED",
        };
    }

    throw new Error(
        "Unexpected ownership reacquisition result.",
    );
}

export async function cleanupExpiredIdempotencyRecords(
    manager: EntityManager,
): Promise<number> {
    if (manager.queryRunner) {
        throw new Error(
            "Cleanup requires a non-transactional manager.",
        );
    }

    const batchSize =
        idempotencyConfig.cleanupBatchSize;

    if (
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 10000
    ) {
        throw new Error("Invalid cleanup batch size.");
    }

    const result = await manager.query(
        `
        DELETE FROM idempotency_records
        WHERE expires_at <= UTC_TIMESTAMP(3)
          AND status IN (?, ?)
        ORDER BY expires_at ASC, id ASC
        LIMIT ${batchSize}
        `,
        [
            IdempotencyStatus.COMPLETED,
            IdempotencyStatus.FAILED,
        ],
    );

    const affectedRows = result.affectedRows;

    if (
        typeof affectedRows !== "number" &&
        (
            typeof affectedRows !== "string" ||
            !/^(0|[1-9][0-9]*)$/.test(affectedRows)
        )
    ) {
        throw new Error(
            "Invalid cleanup result.",
        );
    }

    const deleted = Number(affectedRows);

    if (
        !Number.isSafeInteger(deleted) ||
        deleted < 0 ||
        deleted > batchSize
    ) {
        throw new Error(
            "Unexpected cleanup deletion count.",
        );
    }

    return deleted;
}

export interface IdempotencyCleanupController {
    runOnce(): Promise<number>;
    stop(): Promise<void>;
}

export function startIdempotencyCleanup(
    manager: EntityManager,
): IdempotencyCleanupController {
    if (manager.queryRunner) {
        throw new Error(
            "Cleanup requires a non-transactional manager.",
        );
    }

    let running = false;
    let stopped = false;

    const runOnce = async (): Promise<number> => {
        if (running || stopped) {
            return 0;
        }

        running = true;

        try {
            return await cleanupExpiredIdempotencyRecords(
                manager,
            );
        } catch {
            logger.error({ event: "idempotency.operation.failed", err: (["[Idempotency] Cleanup failed."] as unknown[]).find(value => value instanceof Error) ?? { name: "UnknownError" } }, "Idempotency operation failed");

            return 0;
        } finally {
            running = false;
        }
    };

    const timer = setInterval(
        () => {
            void runOnce();
        },
        idempotencyConfig.cleanupIntervalMs,
    );

    timer.unref();

    return {
        runOnce,

        async stop(): Promise<void> {
            stopped = true;
            clearInterval(timer);

            while (running) {
                await new Promise<void>(resolve =>
                    setTimeout(resolve, 10),
                );
            }
        },
    };
}
