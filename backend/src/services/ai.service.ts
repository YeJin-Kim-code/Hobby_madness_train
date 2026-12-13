import { AppDataSource } from "../config/data-source";
import { loadAiConfig } from "../config/ai.config";
import { HobbyRecord } from "../entities/hobby-record.entity";

import { GroqProvider } from "./groq.provider";
import { AiProviderError } from "./ai-provider.error";

import { AiDailyQuotaService } from "./ai-daily-quota.service";
import { AiRequestLockService } from "./ai-request-lock.service";
import { AiExecutionCoordinator } from "./ai-execution-coordinator";

import { AiPostSummaryCacheService } from "./ai-post-summary-cache.service";
import { AiHobbyAnalysisCacheService } from "./ai-hobby-analysis-cache.service";

import { buildAiSummaryPrompt } from "./ai-summary-prompt";
import { buildAiAnalysisPrompt } from "./ai-analysis-prompt";

import { validateAiSummaryResponse } from "./ai-summary-validator";
import { validateAiAnalysisResponse } from "./ai-analysis-validator";

const provider = new GroqProvider();

const quota =
    new AiDailyQuotaService(AppDataSource);

const locks =
    new AiRequestLockService(AppDataSource);

const coordinator =
    new AiExecutionCoordinator(quota, locks);

const summaryCache =
    new AiPostSummaryCacheService(
        AppDataSource,
        locks,
    );

const analysisCache =
    new AiHobbyAnalysisCacheService(
        AppDataSource,
        locks,
    );

function resolveExecutionConfig() {
    const resolved = loadAiConfig(process.env);

    if (!resolved.available) {
        if (resolved.reason === "DISABLED") {
            throw new AiProviderError(
                "AI_DISABLED",
            );
        }

        throw new AiProviderError(
            "AI_UNAVAILABLE",
        );
    }

    return resolved.config;
}

export const summarizePost = async (
    userId: number,
    postId: number,
): Promise<string> => {
    const config = resolveExecutionConfig();

    return coordinator.run(
        {
            operation: "POST_SUMMARY",
            userId,
            postId,
        },
        {
            readCache: () =>
                summaryCache.readCache(
                    postId,
                    config.model,
                ),

            execute: async context => {
                const snapshot =
                    await summaryCache.readSnapshot(
                        postId,
                    );

                const request =
                    buildAiSummaryPrompt(snapshot);

                const response =
                    await provider.generate(request);

                const summary =
                    validateAiSummaryResponse(
                        response,
                    );

                return summaryCache.saveIfCurrent(
                    userId,
                    snapshot,
                    config.model,
                    summary,
                    context.leases,
                );
            },
        },
    );
};

async function readHobbyStats(
    userId: number,
) {
    const records =
        await AppDataSource
            .getRepository(HobbyRecord)
            .find({
                where: {
                    user: { id: userId },
                },
                relations: {
                    hobby: true,
                },
                select: {
                    id: true,
                    createdAt: true,
                    hobby: {
                        id: true,
                        name: true,
                    },
                },
                order: {
                    createdAt: "DESC",
                    id: "DESC",
                },
            });

    const monthFormatter =
        new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Seoul",
            year: "numeric",
            month: "2-digit",
        });

    const currentMonth =
        monthFormatter.format(new Date());

    const hobbyCount =
        new Map<string, number>();

    let thisMonthCount = 0;

    for (const record of records) {
        const name = record.hobby.name;

        hobbyCount.set(
            name,
            (hobbyCount.get(name) ?? 0) + 1,
        );

        if (
            monthFormatter.format(
                record.createdAt,
            ) === currentMonth
        ) {
            thisMonthCount++;
        }
    }

    let mostActiveHobby = "-";
    let maxCount = 0;

    for (const [name, count] of hobbyCount) {
        if (count > maxCount) {
            maxCount = count;
            mostActiveHobby = name;
        }
    }

    return {
        totalRecords: records.length,
        mostActiveHobby,
        thisMonthCount,
    };
}

export const analyzeHobbyType = async (
    userId: number,
) => {
    const config = resolveExecutionConfig();

    const result = await coordinator.run(
        {
            operation: "HOBBY_ANALYSIS",
            userId,
        },
        {
            readCache: () =>
                analysisCache.readCache(
                    userId,
                    config.model,
                ),

            execute: async context => {
                const snapshot =
                    await analysisCache.readSnapshot(
                        userId,
                    );

                const prompt =
                    buildAiAnalysisPrompt(
                        snapshot.records,
                    );

                const response =
                    await provider.generate(
                        prompt.request,
                    );

                const validated =
                    validateAiAnalysisResponse(
                        response,
                    );

                return analysisCache.saveIfCurrent(
                    snapshot,
                    config.model,
                    {
                        ...validated,
                        sampledRecordCount:
                            prompt.sampledRecordCount,
                    },
                    context.leases,
                );
            },
        },
    );

    const stats =
        await readHobbyStats(userId);

    return {
        type: result.type,
        description: result.description,
        sampledRecordCount:
            result.sampledRecordCount,
        stats,
    };
};
