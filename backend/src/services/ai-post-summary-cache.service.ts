import type {
    DataSource,
    EntityManager,
} from "typeorm";

import { Post } from "../entities/post.entity";

import {
    buildAiSummarySourceHash,
    buildAiCacheIdentityHash,
} from "./ai-source-hash";

import {
    evaluateAiCache,
    calculateAiCacheExpiry,
} from "./ai-cache-policy";

import {
    validateAiSummaryResponse,
} from "./ai-summary-validator";

import {
    buildAiUserLockKey,
    buildAiSummaryLockKey,
    type AiRequestLockService,
    type AiRequestLease,
} from "./ai-request-lock.service";

import type {
    AiCacheLookup,
} from "./ai-execution-coordinator";

export interface AiPostSummarySnapshot {
    readonly postId: number;
    readonly title: string;
    readonly content: string;
    readonly sourceHash: string;
}

export class AiSummaryCacheError extends Error {
    constructor(
        readonly code:
            | "POST_NOT_FOUND"
            | "AI_SOURCE_CHANGED"
            | "AI_REQUEST_IN_PROGRESS",
    ) {
        super(code);
        this.name = "AiSummaryCacheError";
    }
}

function validatePostId(postId: number): void {
    buildAiSummaryLockKey(postId);
}

async function readDatabaseTime(
    manager: EntityManager,
): Promise<Date> {
    const result: unknown =
        await manager.query(
            `
            SELECT CAST(
                FLOOR(
                    UNIX_TIMESTAMP(
                        CURRENT_TIMESTAMP(3)
                    ) * 1000
                ) AS CHAR
            ) AS epoch_ms
            `,
        );

    if (
        !Array.isArray(result) ||
        result.length !== 1
    ) {
        throw new Error(
            "Invalid AI cache database time.",
        );
    }

    const value: unknown =
        result[0]?.epoch_ms;

    if (
        typeof value !== "string" ||
        !/^\d+$/.test(value)
    ) {
        throw new Error(
            "Invalid AI cache timestamp.",
        );
    }

    const epochMs = Number(value);
    const now = new Date(epochMs);

    if (
        !Number.isSafeInteger(epochMs) ||
        epochMs <= 0 ||
        !Number.isFinite(now.getTime())
    ) {
        throw new Error(
            "Invalid AI cache timestamp.",
        );
    }

    return now;
}

function parseUtcEpoch(value: unknown): Date | null {
    if (
        typeof value !== "string" ||
        !/^\d+$/.test(value)
    ) {
        return null;
    }

    const epoch = Number(value);

    if (!Number.isSafeInteger(epoch) || epoch <= 0) {
        return null;
    }

    const date = new Date(epoch);

    return Number.isFinite(date.getTime())
        ? date
        : null;
}

export class AiPostSummaryCacheService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly locks: Pick<
            AiRequestLockService,
            "verifyOwnership"
        >,
    ) {}

    async readSnapshot(
        postId: number,
    ): Promise<AiPostSummarySnapshot> {
        validatePostId(postId);

        const post =
            await this.dataSource
                .getRepository(Post)
                .findOne({
                    where: { id: postId },
                    select: {
                        id: true,
                        title: true,
                        content: true,
                    },
                });

        if (!post) {
            throw new AiSummaryCacheError(
                "POST_NOT_FOUND",
            );
        }

        return Object.freeze({
            postId: post.id,
            title: post.title,
            content: post.content,
            sourceHash:
                buildAiSummarySourceHash(post),
        });
    }

    async readCache(
        postId: number,
        model: string,
    ): Promise<AiCacheLookup<string>> {
        validatePostId(postId);

        return this.dataSource.transaction(
            async (manager) => {
                const { entities, raw } = await manager
                    .getRepository(Post)
                    .createQueryBuilder("post")
                    .select([
                        "post.id",
                        "post.title",
                        "post.content",
                        "post.aiSummary",
                    ])
                    .addSelect([
                        "post.aiSummarySourceHash",
                        "post.aiSummaryCacheHash",
                        "post.aiSummaryModel",
                    ])
                    .addSelect(
                        "CAST(TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', post.ai_summary_generated_at) DIV 1000 AS CHAR)",
                        "generated_ms",
                    )
                    .addSelect(
                        "CAST(TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', post.ai_summary_expires_at) DIV 1000 AS CHAR)",
                        "expires_ms",
                    )
                    .where(
                        "post.id = :postId",
                        { postId },
                    )
                    .getRawAndEntities();

                const post = entities[0];

                if (!post) {
                    throw new AiSummaryCacheError(
                        "POST_NOT_FOUND",
                    );
                }

                const sourceHash =
                    buildAiSummarySourceHash(post);

                const cacheHash =
                    buildAiCacheIdentityHash({
                        operation: "POST_SUMMARY",
                        sourceHash,
                        model,
                    });

                const now =
                    await readDatabaseTime(manager);

                const decision = evaluateAiCache(
                    {
                        sourceHash:
                            post.aiSummarySourceHash,
                        cacheHash:
                            post.aiSummaryCacheHash,
                        model:
                            post.aiSummaryModel,
                        generatedAt:
                            parseUtcEpoch(raw[0]?.generated_ms),
                        expiresAt:
                            parseUtcEpoch(raw[0]?.expires_ms),
                    },
                    {
                        operation: "POST_SUMMARY",
                        sourceHash,
                        cacheHash,
                        model,
                    },
                    now,
                );

                if (
                    !decision.valid ||
                    typeof post.aiSummary !== "string"
                ) {
                    return { hit: false };
                }

                try {
                    const summary =
                        validateAiSummaryResponse({
                            content: post.aiSummary,
                            finishReason: "stop",
                        });

                    return {
                        hit: true,
                        value: summary,
                    };
                } catch {
                    return { hit: false };
                }
            },
        );
    }

    async saveIfCurrent(
        userId: number,
        snapshot: AiPostSummarySnapshot,
        model: string,
        summary: string,
        leases: readonly AiRequestLease[],
    ): Promise<string> {
        validatePostId(snapshot.postId);

        const userKey =
            buildAiUserLockKey(userId);

        const summaryKey =
            buildAiSummaryLockKey(
                snapshot.postId,
            );

        if (
            leases.length !== 2 ||
            leases[0]?.key !== userKey ||
            leases[1]?.key !== summaryKey
        ) {
            throw new AiSummaryCacheError(
                "AI_REQUEST_IN_PROGRESS",
            );
        }

        const validatedSummary =
            validateAiSummaryResponse({
                content: summary,
                finishReason: "stop",
            });

        const snapshotHash =
            buildAiSummarySourceHash(snapshot);

        if (
            snapshotHash !== snapshot.sourceHash
        ) {
            throw new AiSummaryCacheError(
                "AI_SOURCE_CHANGED",
            );
        }

        const cacheHash =
            buildAiCacheIdentityHash({
                operation: "POST_SUMMARY",
                sourceHash: snapshotHash,
                model,
            });

        return this.dataSource.transaction(
            async (manager) => {
                for (const lease of leases) {
                    const owned =
                        await this.locks.verifyOwnership(
                            manager,
                            lease,
                        );

                    if (!owned) {
                        throw new AiSummaryCacheError(
                            "AI_REQUEST_IN_PROGRESS",
                        );
                    }
                }

                const repository =
                    manager.getRepository(Post);

                const current = await repository
                    .createQueryBuilder("post")
                    .select([
                        "post.id",
                        "post.title",
                        "post.content",
                    ])
                    .where(
                        "post.id = :postId",
                        {
                            postId: snapshot.postId,
                        },
                    )
                    .setLock("pessimistic_write")
                    .getOne();

                if (!current) {
                    throw new AiSummaryCacheError(
                        "POST_NOT_FOUND",
                    );
                }

                const currentHash =
                    buildAiSummarySourceHash(
                        current,
                    );

                if (
                    currentHash !== snapshotHash
                ) {
                    throw new AiSummaryCacheError(
                        "AI_SOURCE_CHANGED",
                    );
                }

                for (const lease of leases) {
                    if (
                        !await this.locks.verifyOwnership(
                            manager,
                            lease,
                        )
                    ) {
                        throw new AiSummaryCacheError(
                            "AI_REQUEST_IN_PROGRESS",
                        );
                    }
                }

                const generatedAt =
                    await readDatabaseTime(manager);

                const expiresAt =
                    calculateAiCacheExpiry(
                        "POST_SUMMARY",
                        generatedAt,
                    );

                const result =
                    await repository
                        .createQueryBuilder()
                        .update(Post)
                        .set({
                            aiSummary:
                                validatedSummary,
                            aiSummarySourceHash:
                                snapshotHash,
                            aiSummaryCacheHash:
                                cacheHash,
                            aiSummaryModel:
                                model,
                            aiSummaryGeneratedAt:
                                () => "UTC_TIMESTAMP(3)",
                            aiSummaryExpiresAt:
                                () => "TIMESTAMPADD(MICROSECOND, :ttlUs, UTC_TIMESTAMP(3))",
                            updatedAt:
                                () => "updated_at",
                        })
                        .where(
                            "id = :postId",
                            {
                                postId:
                                    snapshot.postId,
                            },
                        )
                        .setParameter(
                            "ttlUs",
                            (
                                expiresAt.getTime() -
                                generatedAt.getTime()
                            ) * 1000,
                        )
                        .execute();

                if (result.affected !== 1) {
                    throw new Error(
                        "AI summary cache update failed.",
                    );
                }

                return validatedSummary;
            },
        );
    }
}