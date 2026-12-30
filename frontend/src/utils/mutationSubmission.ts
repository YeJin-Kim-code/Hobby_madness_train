import {
    IdempotencyOperationManager,
} from "./idempotencyOperation";

import {
    executeMutationAttempt,
} from "./idempotencyRetry";

export type MutationPayload =
    | null
    | boolean
    | number
    | string
    | readonly MutationPayload[]
    | { readonly [key: string]: MutationPayload };

export type MutationSubmissionErrorCode =
    | "SUBMISSION_IN_PROGRESS"
    | "PENDING_OPERATION"
    | "AUTH_STATE_CHANGED"
    | "RETRY_WINDOW_EXPIRED";

export class MutationSubmissionError extends Error {
    public readonly code: MutationSubmissionErrorCode;

    constructor(
        code: MutationSubmissionErrorCode,
    ) {
        super(code);
        this.code = code;
        this.name = "MutationSubmissionError";
    }
}

function canonicalize(
    value: MutationPayload,
): MutationPayload {
    if (Array.isArray(value)) {
        return value.map(canonicalize);
    }

    if (value !== null && typeof value === "object") {
        const result: Record<string, MutationPayload> =
            Object.create(null);

        const object = value as Record<
            string,
            MutationPayload
        >;

        for (const key of Object.keys(object).sort()) {
            result[key] = canonicalize(object[key]);
        }

        return result;
    }

    if (
        typeof value === "number" &&
        !Number.isFinite(value)
    ) {
        throw new Error("Invalid mutation payload.");
    }

    return value;
}

export const MAX_MUTATION_RETRY_AGE_MS =
    55 * 60 * 1000;

export class MutationSubmission {
    private readonly manager =
        new IdempotencyOperationManager();

    private running = false;

    private generation: number | null = null;

    private readonly getGeneration: () => number;

    constructor(
        getGeneration: () => number,
    ) {
        this.getGeneration = getGeneration;
    }

    isSubmitting(): boolean {
        return this.running;
    }

    hasPendingOperation(): boolean {
        return this.manager.getCurrent() !== null;
    }

    async submit<T>(
        scope: string,
        payload: MutationPayload,
        request: (
            key: string,
            snapshot: MutationPayload,
        ) => Promise<T>,
    ): Promise<T> {
        if (this.running) {
            throw new MutationSubmissionError(
                "SUBMISSION_IN_PROGRESS",
            );
        }

        const generation = this.getGeneration();

        if (
            this.generation !== null &&
            this.generation !== generation
        ) {
            throw new MutationSubmissionError(
                "AUTH_STATE_CHANGED",
            );
        }

        const existing = this.manager.getCurrent();

        if (existing) {
            const age = Date.now() - existing.createdAt;

            if (
                age < 0 ||
                age >= MAX_MUTATION_RETRY_AGE_MS
            ) {
                throw new MutationSubmissionError(
                    "RETRY_WINDOW_EXPIRED",
                );
            }
        }

        const snapshot = canonicalize(payload);

        const identity = JSON.stringify([
            generation,
            scope,
            snapshot,
        ]);

        if (
            this.manager.getCurrent() &&
            !this.manager.matchesIdentity(identity)
        ) {
            throw new MutationSubmissionError(
                "PENDING_OPERATION",
            );
        }

        this.running = true;
        this.generation = generation;

        try {
            return await executeMutationAttempt(
                this.manager,
                identity,
                async key => {
                    const result = await request(
                        key,
                        snapshot,
                    );

                    if (
                        this.getGeneration() !== generation
                    ) {
                        throw new MutationSubmissionError(
                            "AUTH_STATE_CHANGED",
                        );
                    }

                    return result;
                },
            );
        } finally {
            this.running = false;

            if (!this.manager.getCurrent()) {
                this.generation = null;
            }
        }
    }

    discardPending(): boolean {
        if (this.running) {
            return false;
        }

        const operation = this.manager.getCurrent();

        if (!operation) {
            return false;
        }

        const discarded = this.manager.cancel(
            operation.key,
        );

        if (discarded) {
            this.generation = null;
        }

        return discarded;
    }
}
