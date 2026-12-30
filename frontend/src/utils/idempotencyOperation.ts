import {
    createIdempotencyKey,
} from "./idempotencyKey";

export interface IdempotencyOperation {
    readonly key: string;
    readonly identity: string;
    readonly createdAt: number;
}

export class IdempotencyOperationManager {
    private current: IdempotencyOperation | null = null;

    getCurrent(): IdempotencyOperation | null {
        return this.current;
    }

    begin(identity: string): IdempotencyOperation {
        if (
            typeof identity !== "string" ||
            identity.trim().length === 0
        ) {
            throw new Error(
                "Invalid operation identity.",
            );
        }

        if (this.current) {
            if (this.current.identity !== identity) {
                throw new Error(
                    "A different operation is already active.",
                );
            }

            return this.current;
        }

        const operation = Object.freeze({
            key: createIdempotencyKey(),
            identity,
            createdAt: Date.now(),
        });

        this.current = operation;

        return operation;
    }

    startNew(
        identity: string,
        previousKey?: string,
    ): IdempotencyOperation {
        if (
            typeof identity !== "string" ||
            identity.trim().length === 0
        ) {
            throw new Error(
                "Invalid operation identity.",
            );
        }

        if (this.current) {
            if (this.current.key !== previousKey) {
                throw new Error(
                    "Explicit operation replacement required.",
                );
            }
        } else if (previousKey !== undefined) {
            throw new Error(
                "Previous operation is no longer active.",
            );
        }

        const operation = Object.freeze({
            key: createIdempotencyKey(),
            identity,
            createdAt: Date.now(),
        });

        this.current = operation;

        return operation;
    }

    matchesIdentity(identity: string): boolean {
        return this.current?.identity === identity;
    }

    retry(key: string): IdempotencyOperation {
        if (
            !this.current ||
            this.current.key !== key
        ) {
            throw new Error(
                "Operation is no longer active.",
            );
        }

        return this.current;
    }

    complete(key: string): boolean {
        return this.clearIfCurrent(key);
    }

    cancel(key: string): boolean {
        return this.clearIfCurrent(key);
    }

    private clearIfCurrent(key: string): boolean {
        if (
            !this.current ||
            this.current.key !== key
        ) {
            return false;
        }

        this.current = null;

        return true;
    }
}
