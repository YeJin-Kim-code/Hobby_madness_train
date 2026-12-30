import { getRequestLogger } from "../utils/request-context";
﻿import type { EntityManager } from "typeorm";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import {
    createIdempotencyScope,
} from "../utils/idempotency-scope";

import {
    validateIdempotencyKey,
} from "../utils/idempotency-key";

import {
    createRequestFingerprint,
} from "../utils/idempotency-fingerprint";

import {
    normalizeRequestData,
} from "../utils/idempotency-normalize";

import {
    registerIdempotencyRequest,
    findIdempotencyRequest,
    assertDuplicateRequestCanProceed,
    readCompletedIdempotencyResponse,
    reacquireIdempotencyRequest,
    executeIdempotencyWithRecovery,
} from "./idempotency.service";

import type {
    IdempotencyExecutionInput,
    IdempotencyExecutionResult,
    IdempotencyRequestContext,
} from "./idempotency.types";

const MAX_ATTEMPTS = 3;

function conflict(): never {
    throw new AppError(
        409,
        ErrorCode.IDEMPOTENCY_IN_PROGRESS,
        "Request state changed. Please retry.",
    );
}

function snapshot(value: unknown): unknown {
    return JSON.parse(
        normalizeRequestData(value),
    );
}

function deepFreeze(value: unknown): void {
    if (value !== null && typeof value === "object") {
        for (const child of Object.values(value)) {
            deepFreeze(child);
        }

        Object.freeze(value);
    }
}

async function executeIdempotentRequestInternal(
    manager: EntityManager,
    input: IdempotencyExecutionInput,
): Promise<IdempotencyExecutionResult> {
    if (manager.queryRunner) {
        throw new Error(
            "Executor requires a non-transactional manager.",
        );
    }

    const scope = createIdempotencyScope(
        input.context.userId,
        input.context.apiScope,
    );

    const key = validateIdempotencyKey(
        input.context.key,
    );

    const context: IdempotencyRequestContext = {
        userId: scope.userId,
        apiScope: scope.apiScope,
        key,
        method: input.context.method.toUpperCase(),
        params: snapshot(input.context.params),
        query: snapshot(input.context.query),
        body: snapshot(input.context.body),
    };

    deepFreeze(context);

    const fingerprint = createRequestFingerprint({
        method: context.method,
        apiScope: context.apiScope,
        params: context.params,
        query: context.query,
        body: context.body,
    });

    const request = {
        scope,
        key,
        fingerprint,
    };

    const execute = async (
        ownerToken: string,
    ): Promise<IdempotencyExecutionResult> => {
        const response =
            await executeIdempotencyWithRecovery(
                manager,
                {
                    ...request,
                    ownerToken,
                },
                tx => input.operation(tx, context),
            );

        return {
            ...response,
            replayed: false,
        };
    };

    for (
        let attempt = 0;
        attempt < MAX_ATTEMPTS;
        attempt++
    ) {
        const registered =
            await registerIdempotencyRequest(
                manager,
                request,
            );

        if (registered.kind === "REGISTERED") {
            return execute(registered.ownerToken);
        }

        const lookup =
            await findIdempotencyRequest(
                manager,
                scope,
                key,
            );

        if (lookup.kind === "NOT_FOUND") {
            continue;
        }

        if (lookup.kind === "EXPIRED") {
            await manager.query(
                `
                DELETE FROM idempotency_records
                WHERE id = ?
                  AND user_id = ?
                  AND api_scope = ?
                  AND idempotency_key = ?
                  AND expires_at <= UTC_TIMESTAMP(3)
                  AND status IN (?, ?)
                `,
                [
                    lookup.record.id,
                    scope.userId,
                    scope.apiScope,
                    key,
                    "COMPLETED",
                    "FAILED",
                ],
            );

            continue;
        }

        assertDuplicateRequestCanProceed(
            lookup,
            fingerprint,
        );

        if (lookup.kind === "COMPLETED") {
            const response =
                await readCompletedIdempotencyResponse(
                    manager,
                    request,
                );

            if (response !== null) {
                return {
                    ...response,
                    replayed: true,
                };
            }

            continue;
        }

        if (
            lookup.kind === "FAILED" ||
            lookup.kind === "LEASE_EXPIRED"
        ) {
            const acquired =
                await reacquireIdempotencyRequest(
                    manager,
                    request,
                );

            if (acquired.kind === "ACQUIRED") {
                return execute(acquired.ownerToken);
            }

            continue;
        }

        return conflict();
    }

    return conflict();
}


export async function executeIdempotentRequest(
    manager: EntityManager,
    input: IdempotencyExecutionInput,
): Promise<IdempotencyExecutionResult> {
    try {
        const result =
            await executeIdempotentRequestInternal(
                manager,
                input,
            );

        if (result.replayed) {
            try {
                const scope = createIdempotencyScope(
                    input.context.userId,
                    input.context.apiScope,
                );

                getRequestLogger().info(
                    {
                        event: "idempotency.response.replayed",
                        userId: scope.userId,
                        apiScope: scope.apiScope,
                        statusCode: result.statusCode,
                    },
                    "Stored idempotent response reused",
                );
            } catch {
                // Logging must not change execution behavior.
            }
        }

        return result;
    } catch (error) {
        if (error instanceof AppError) {
            const event =
                error.code === ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH
                    ? "idempotency.payload.conflict"
                    : error.code === ErrorCode.IDEMPOTENCY_IN_PROGRESS
                        ? "idempotency.request.in_progress"
                        : error.code === ErrorCode.IDEMPOTENCY_OWNERSHIP_LOST
                            ? "idempotency.ownership.lost"
                            : undefined;

            if (event) {
                try {
                    const scope = createIdempotencyScope(
                        input.context.userId,
                        input.context.apiScope,
                    );

                    getRequestLogger().warn(
                        {
                            event,
                            userId: scope.userId,
                            apiScope: scope.apiScope,
                            errorCode: error.code,
                            statusCode: error.statusCode,
                        },
                        "Idempotency request rejected",
                    );
                } catch {
                    // Preserve the original error.
                }
            }
        }

        throw error;
    }
}
