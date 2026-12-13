import {
    AI_CONCURRENCY_LIMITS,
} from "../config/ai-execution-policy.config";

export interface AiConcurrencyPermit {
    release(): void;
}

export class AiConcurrencyLimiter {
    private activeCount = 0;

    constructor(
        private readonly limit: number =
            AI_CONCURRENCY_LIMITS.perInstance,
    ) {
        if (
            !Number.isSafeInteger(limit) ||
            limit < 1
        ) {
            throw new RangeError(
                "Invalid AI concurrency limit.",
            );
        }
    }

    get active(): number {
        return this.activeCount;
    }

    get capacity(): number {
        return this.limit;
    }

    get available(): number {
        return this.limit - this.activeCount;
    }

    tryAcquire(): AiConcurrencyPermit | null {
        if (this.activeCount >= this.limit) {
            return null;
        }

        this.activeCount++;

        let released = false;

        return Object.freeze({
            release: (): void => {
                if (released) {
                    return;
                }

                released = true;
                this.activeCount--;
            },
        });
    }
}

export const aiConcurrencyLimiter =
    new AiConcurrencyLimiter();