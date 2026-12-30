import type {
    AiProvider,
    AiProviderRequest,
    AiProviderResponse,
} from "../../src/services/ai-provider.types";

import {
    AiProviderError,
    type AiProviderErrorCode,
} from "../../src/services/ai-provider.error";

export type MockAiOutcome =
    | {
        readonly kind: "success";
        readonly response: AiProviderResponse;
        readonly delayMs?: number;
    }
    | {
        readonly kind: "failure";
        readonly code: AiProviderErrorCode;
        readonly delayMs?: number;
    };

function wait(
    delayMs: number,
    signal?: AbortSignal,
): Promise<void> {
    if (signal?.aborted) {
        return Promise.reject(
            new AiProviderError("AI_CANCELLED"),
        );
    }

    if (delayMs === 0) {
        return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
            clearTimeout(timer);

            signal?.removeEventListener(
                "abort",
                onAbort,
            );

            reject(
                new AiProviderError("AI_CANCELLED"),
            );
        };

        const timer = setTimeout(() => {
            signal?.removeEventListener(
                "abort",
                onAbort,
            );

            resolve();
        }, delayMs);

        signal?.addEventListener(
            "abort",
            onAbort,
            { once: true },
        );
    });
}

export class MockAiProvider implements AiProvider {
    private readonly outcomes: MockAiOutcome[];
    private calls = 0;

    constructor(
        outcomes: readonly MockAiOutcome[],
    ) {
        this.outcomes = outcomes.map((outcome) => {
            const delayMs = outcome.delayMs ?? 0;

            if (
                !Number.isSafeInteger(delayMs) ||
                delayMs < 0 ||
                delayMs > 60000
            ) {
                throw new Error(
                    "Invalid mock response delay.",
                );
            }

            return structuredClone(outcome);
        });
    }

    get callCount(): number {
        return this.calls;
    }

    get remainingOutcomes(): number {
        return this.outcomes.length;
    }

    async generate(
        request: AiProviderRequest,
    ): Promise<AiProviderResponse> {
        if (request.signal?.aborted) {
            throw new AiProviderError("AI_CANCELLED");
        }

        this.calls++;

        const outcome = this.outcomes.shift();

        if (!outcome) {
            throw new Error(
                "Unexpected AI call: mock outcomes exhausted.",
            );
        }

        await wait(
            outcome.delayMs ?? 0,
            request.signal,
        );

        if (request.signal?.aborted) {
            throw new AiProviderError("AI_CANCELLED");
        }

        if (outcome.kind === "failure") {
            throw new AiProviderError(outcome.code);
        }

        return structuredClone(outcome.response);
    }
}