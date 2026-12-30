let generation = 0;

export class AuthGenerationChangedError extends Error {
    constructor() {
        super("Authentication generation changed.");
        this.name = "AuthGenerationChangedError";
    }
}

export function getAuthGeneration(): number {
    return generation;
}

export function advanceAuthGeneration(): void {
    generation += 1;
}

export function assertAuthGeneration(
    expected: number
): void {
    if (generation !== expected) {
        throw new AuthGenerationChangedError();
    }
}
