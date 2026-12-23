import type {
    DataSource,
    EntityManager,
} from "typeorm";

import {
    AI_INPUT_LIMITS,
} from "../config/ai-policy.config";

import {
    AI_CACHE_TTL_MS,
} from "../config/ai-execution-policy.config";

import {
    AiHobbyDataRevisionService,
} from "./ai-hobby-data-revision.service";

import {
    buildAiAnalysisSourceHash,
    buildAiCacheIdentityHash,
} from "./ai-source-hash";

import {
    evaluateAiCache,
} from "./ai-cache-policy";

import {
    validateAiAnalysisResponse,
} from "./ai-analysis-validator";

import {
    buildAiUserLockKey,
    type AiRequestLease,
    type AiRequestLockService,
} from "./ai-request-lock.service";

import type {
    AiCacheLookup,
} from "./ai-execution-coordinator";

import type {
    AiAnalysisRecordSource,
} from "./ai-analysis-input";

type AnalysisResult =
    ReturnType<typeof validateAiAnalysisResponse>;

export interface AiHobbyAnalysisResult {
    readonly type: AnalysisResult["type"];
    readonly description: string;
    readonly sampledRecordCount: number;
}

export interface AiHobbyAnalysisSnapshot {
    readonly userId: number;
    readonly sourceRevision: string;
    readonly sourceHash: string;
    readonly records: readonly AiAnalysisRecordSource[];
}

export class AiAnalysisCacheError extends Error {
    constructor(
        readonly code:
            | "HOBBY_RECORD_NOT_FOUND"
            | "AI_SOURCE_CHANGED"
            | "AI_REQUEST_IN_PROGRESS",
    ) {
        super(code);
        this.name = "AiAnalysisCacheError";
    }
}

function parseEpoch(
    value: unknown,
): Date | null {
    if (
        typeof value !== "string" ||
        !/^\d+$/.test(value)
    ) {
        return null;
    }

    const epoch = Number(value);
    const date = new Date(epoch);

    if (
        !Number.isSafeInteger(epoch) ||
        epoch <= 0 ||
        !Number.isFinite(date.getTime())
    ) {
        return null;
    }

    return date;
}

export class AiHobbyAnalysisCacheService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly locks: Pick<
            AiRequestLockService,
            "verifyOwnership"
        >,
        private readonly revisions =
            new AiHobbyDataRevisionService(),
    ) {}

    private async readRecords(
        manager: EntityManager,
        userId: number,
    ): Promise<readonly AiAnalysisRecordSource[]> {
        const result: unknown =
            await manager.query(
                `
                SELECT
                    r.title,
                    r.content,
                    r.goal_achieved AS goalAchieved,
                    h.name AS hobbyName
                FROM hobby_records r
                INNER JOIN hobbies h
                    ON h.id = r.hobby_id
                WHERE r.user_id = ?
                ORDER BY
                    r.created_at DESC,
                    r.id DESC
                LIMIT ?
                `,
                [
                    userId,
                    AI_INPUT_LIMITS.hobbyRecordMaxCount,
                ],
            );

        if (!Array.isArray(result)) {
            throw new Error(
                "Invalid AI analysis record result.",
            );
        }

        return Object.freeze(
            result.map((row) => {
                if (
                    !row ||
                    typeof row.title !== "string" ||
                    typeof row.content !== "string" ||
                    typeof row.hobbyName !== "string" ||
                    ![
                        0, 1, false, true,
                    ].includes(row.goalAchieved)
                ) {
                    throw new Error(
                        "Invalid AI analysis record.",
                    );
                }

                return Object.freeze({
                    title: row.title,
                    content: row.content,
                    goalAchieved:
                        row.goalAchieved === 1 ||
                        row.goalAchieved === true,
                    hobby: Object.freeze({
                        name: row.hobbyName,
                    }),
                });
            }),
        );
    }

    private async readSnapshotInTransaction(
        manager: EntityManager,
        userId: number,
    ): Promise<AiHobbyAnalysisSnapshot> {
        const sourceRevision =
            await this.revisions
                .getOrInitializeForUpdate(
                    manager,
                    userId,
                );

        const records =
            await this.readRecords(
                manager,
                userId,
            );

        if (records.length === 0) {
            throw new AiAnalysisCacheError(
                "HOBBY_RECORD_NOT_FOUND",
            );
        }

        return Object.freeze({
            userId,
            sourceRevision,
            sourceHash:
                buildAiAnalysisSourceHash(records),
            records,
        });
    }

    async readSnapshot(
        userId: number,
    ): Promise<AiHobbyAnalysisSnapshot> {
        buildAiUserLockKey(userId);

        return this.dataSource.transaction(
            "READ COMMITTED",
            manager =>
                this.readSnapshotInTransaction(
                    manager,
                    userId,
                ),
        );
    }

    async readCache(
        userId: number,
        model: string,
    ): Promise<
        AiCacheLookup<AiHobbyAnalysisResult>
    > {
        buildAiUserLockKey(userId);

        return this.dataSource.transaction(
            "READ COMMITTED",
            async manager => {
                const snapshot =
                    await this.readSnapshotInTransaction(
                        manager,
                        userId,
                    );

                const cacheHash =
                    buildAiCacheIdentityHash({
                        operation: "HOBBY_ANALYSIS",
                        sourceHash:
                            snapshot.sourceHash,
                        model,
                    });

                const rows: unknown =
                    await manager.query(
                        `
                        SELECT
                            analysis_type AS type,
                            description,
                            source_hash AS sourceHash,
                            CAST(source_revision AS CHAR)
                                AS sourceRevision,
                            cache_hash AS cacheHash,
                            model,
                            sampled_record_count
                                AS sampledRecordCount,
                            CAST(
                                TIMESTAMPDIFF(
                                    MICROSECOND,
                                    '1970-01-01 00:00:00',
                                    generated_at
                                ) DIV 1000 AS CHAR
                            ) AS generatedMs,
                            CAST(
                                TIMESTAMPDIFF(
                                    MICROSECOND,
                                    '1970-01-01 00:00:00',
                                    expires_at
                                ) DIV 1000 AS CHAR
                            ) AS expiresMs,
                            CAST(
                                TIMESTAMPDIFF(
                                    MICROSECOND,
                                    '1970-01-01 00:00:00',
                                    UTC_TIMESTAMP(3)
                                ) DIV 1000 AS CHAR
                            ) AS nowMs
                        FROM ai_hobby_analysis_cache
                        WHERE user_id = ?
                        `,
                        [userId],
                    );

                if (!Array.isArray(rows)) {
                    throw new Error(
                        "Invalid AI analysis cache result.",
                    );
                }

                if (rows.length === 0) {
                    return { hit: false };
                }

                if (rows.length !== 1) {
                    throw new Error(
                        "Unexpected AI analysis cache rows.",
                    );
                }

                const row = rows[0];

                const now = parseEpoch(row.nowMs);

                if (!now) {
                    throw new Error(
                        "Invalid AI cache database time.",
                    );
                }

                const decision = evaluateAiCache(
                    {
                        sourceHash: row.sourceHash,
                        sourceRevision:
                            row.sourceRevision,
                        cacheHash: row.cacheHash,
                        model: row.model,
                        generatedAt:
                            parseEpoch(row.generatedMs),
                        expiresAt:
                            parseEpoch(row.expiresMs),
                    },
                    {
                        operation: "HOBBY_ANALYSIS",
                        sourceHash:
                            snapshot.sourceHash,
                        sourceRevision:
                            snapshot.sourceRevision,
                        cacheHash,
                        model,
                    },
                    now,
                );

                if (
                    !decision.valid ||
                    !Number.isSafeInteger(
                        row.sampledRecordCount,
                    ) ||
                    row.sampledRecordCount < 1 ||
                    row.sampledRecordCount >
                        snapshot.records.length
                ) {
                    return { hit: false };
                }

                try {
                    const validated =
                        validateAiAnalysisResponse({
                            finishReason: "stop",
                            content: JSON.stringify({
                                type: row.type,
                                description:
                                    row.description,
                            }),
                        });

                    return {
                        hit: true,
                        value: Object.freeze({
                            ...validated,
                            sampledRecordCount:
                                row.sampledRecordCount,
                        }),
                    };
                } catch {
                    return { hit: false };
                }
            },
        );
    }

    async saveIfCurrent(
        snapshot: AiHobbyAnalysisSnapshot,
        model: string,
        result: AiHobbyAnalysisResult,
        leases: readonly AiRequestLease[],
    ): Promise<AiHobbyAnalysisResult> {
        const userKey =
            buildAiUserLockKey(snapshot.userId);

        const lease = leases[0];

        if (
            leases.length !== 1 ||
            !lease ||
            lease.key !== userKey
        ) {
            throw new AiAnalysisCacheError(
                "AI_REQUEST_IN_PROGRESS",
            );
        }

        const validated =
            validateAiAnalysisResponse({
                finishReason: "stop",
                content: JSON.stringify({
                    type: result.type,
                    description: result.description,
                }),
            });

        if (
            !Number.isSafeInteger(
                result.sampledRecordCount,
            ) ||
            result.sampledRecordCount < 1 ||
            result.sampledRecordCount >
                snapshot.records.length ||
            result.sampledRecordCount >
                AI_INPUT_LIMITS.hobbyRecordMaxCount
        ) {
            throw new Error(
                "Invalid AI sampled record count.",
            );
        }

        const sourceHash =
            buildAiAnalysisSourceHash(
                snapshot.records,
            );

        if (
            sourceHash !== snapshot.sourceHash
        ) {
            throw new AiAnalysisCacheError(
                "AI_SOURCE_CHANGED",
            );
        }

        const cacheHash =
            buildAiCacheIdentityHash({
                operation: "HOBBY_ANALYSIS",
                sourceHash,
                model,
            });

        const ttlUs =
            AI_CACHE_TTL_MS.HOBBY_ANALYSIS * 1000;

        return this.dataSource.transaction(
            "READ COMMITTED",
            async manager => {
                if (
                    !await this.locks.verifyOwnership(
                        manager,
                        lease,
                    )
                ) {
                    throw new AiAnalysisCacheError(
                        "AI_REQUEST_IN_PROGRESS",
                    );
                }

                const current =
                    await this.readSnapshotInTransaction(
                        manager,
                        snapshot.userId,
                    );

                if (
                    current.sourceRevision !==
                        snapshot.sourceRevision ||
                    current.sourceHash !==
                        snapshot.sourceHash
                ) {
                    throw new AiAnalysisCacheError(
                        "AI_SOURCE_CHANGED",
                    );
                }

                if (
                    !await this.locks.verifyOwnership(
                        manager,
                        lease,
                    )
                ) {
                    throw new AiAnalysisCacheError(
                        "AI_REQUEST_IN_PROGRESS",
                    );
                }

                await manager.query(
                    `
                    INSERT INTO ai_hobby_analysis_cache (
                        user_id,
                        analysis_type,
                        description,
                        source_hash,
                        source_revision,
                        cache_hash,
                        model,
                        sampled_record_count,
                        generated_at,
                        expires_at
                    )
                    VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?,
                        UTC_TIMESTAMP(3),
                        TIMESTAMPADD(
                            MICROSECOND,
                            ?,
                            UTC_TIMESTAMP(3)
                        )
                    )
                    ON DUPLICATE KEY UPDATE
                        analysis_type = VALUES(analysis_type),
                        description = VALUES(description),
                        source_hash = VALUES(source_hash),
                        source_revision = VALUES(source_revision),
                        cache_hash = VALUES(cache_hash),
                        model = VALUES(model),
                        sampled_record_count =
                            VALUES(sampled_record_count),
                        generated_at = VALUES(generated_at),
                        expires_at = VALUES(expires_at)
                    `,
                    [
                        snapshot.userId,
                        validated.type,
                        validated.description,
                        sourceHash,
                        snapshot.sourceRevision,
                        cacheHash,
                        model,
                        result.sampledRecordCount,
                        ttlUs,
                    ],
                );

                return Object.freeze({
                    ...validated,
                    sampledRecordCount:
                        result.sampledRecordCount,
                });
            },
        );
    }
}