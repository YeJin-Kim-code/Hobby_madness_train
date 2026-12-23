import type { EntityManager } from "typeorm";

import type {
    IdempotencyApiScope,
} from "../utils/idempotency-scope";

import type {
    IdempotencyStoredResponse,
} from "./idempotency.service";

export interface IdempotencyRequestContext {
    readonly userId: number;
    readonly apiScope: IdempotencyApiScope;
    readonly key: string;
    readonly method: string;
    readonly params: unknown;
    readonly query: unknown;
    readonly body: unknown;
}

export type IdempotencyRequestOperation = (
    manager: EntityManager,
    context: Readonly<IdempotencyRequestContext>,
) => Promise<IdempotencyStoredResponse>;

export interface IdempotencyExecutionInput {
    readonly context: Readonly<IdempotencyRequestContext>;
    readonly operation: IdempotencyRequestOperation;
}

export interface IdempotencyExecutionResult
    extends IdempotencyStoredResponse {
    readonly replayed: boolean;
}

export type IdempotencyExecutor = (
    manager: EntityManager,
    input: IdempotencyExecutionInput,
) => Promise<IdempotencyExecutionResult>;
