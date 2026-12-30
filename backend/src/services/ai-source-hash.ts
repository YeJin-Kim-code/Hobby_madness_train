import { createHash } from "node:crypto";

import {
    AI_POLICY_VERSIONS,
} from "../config/ai-policy.config";

import type {
    AiSummarySource,
} from "./ai-summary-input";

import type {
    AiAnalysisRecordSource,
} from "./ai-analysis-input";

import type {
    AiOperation,
} from "./ai-provider.types";

function sha256(value: string): string {
    return createHash("sha256")
        .update(value, "utf8")
        .digest("hex");
}

export function buildAiSummarySourceHash(
    source: AiSummarySource,
): string {
    const serialized = JSON.stringify({
        operation: "POST_SUMMARY",
        title: source.title,
        content: source.content,
    });

    return sha256(serialized);
}

/**
 * Supply records in deterministic newest-first order.
 * Hash raw source fields before masking or truncation.
 */
export function buildAiAnalysisSourceHash(
    sources: readonly AiAnalysisRecordSource[],
): string {
    const records = sources.map(source => ({
        hobbyName: source.hobby.name,
        title: source.title,
        content: source.content,
        goalAchieved: source.goalAchieved,
    }));

    const serialized = JSON.stringify({
        operation: "HOBBY_ANALYSIS",
        records,
    });

    return sha256(serialized);
}

export interface AiCacheIdentity {
    readonly operation: AiOperation;
    readonly sourceHash: string;
    readonly model: string;
}

export function buildAiCacheIdentityHash(
    identity: AiCacheIdentity,
): string {
    if (
        !/^[a-f0-9]{64}$/.test(
            identity.sourceHash,
        )
    ) {
        throw new Error(
            "Invalid AI source hash.",
        );
    }

    if (!identity.model.trim()) {
        throw new Error(
            "Invalid AI model.",
        );
    }

    if (
        identity.operation !== "POST_SUMMARY" &&
        identity.operation !== "HOBBY_ANALYSIS"
    ) {
        throw new Error(
            "Invalid AI operation.",
        );
    }

    const isSummary =
        identity.operation === "POST_SUMMARY";

    const serialized = JSON.stringify({
        operation: identity.operation,
        sourceHash: identity.sourceHash,
        model: identity.model,

        inputVersion:
            AI_POLICY_VERSIONS.input,

        promptVersion: isSummary
            ? AI_POLICY_VERSIONS.summaryPrompt
            : AI_POLICY_VERSIONS.analysisPrompt,

        validationVersion: isSummary
            ? AI_POLICY_VERSIONS.summaryValidation
            : AI_POLICY_VERSIONS.analysisValidation,
    });

    return sha256(serialized);
}