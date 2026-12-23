import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

function invalidData(): never {
    throw new AppError(
        400,
        ErrorCode.BAD_REQUEST,
        "Request data cannot be normalized.",
    );
}

export function normalizeRequestData(
    value: unknown,
): string {
    const active = new WeakSet<object>();

    function serialize(
        input: unknown,
        depth: number,
    ): string {
        if (depth > 64) {
            return invalidData();
        }

        if (input === null) {
            return "null";
        }

        if (
            typeof input === "string" ||
            typeof input === "boolean"
        ) {
            return JSON.stringify(input);
        }

        if (typeof input === "number") {
            if (!Number.isFinite(input)) {
                return invalidData();
            }

            return JSON.stringify(input);
        }

        if (typeof input !== "object") {
            return invalidData();
        }

        if (active.has(input)) {
            return invalidData();
        }

        active.add(input);

        try {
            if (Array.isArray(input)) {
                const items: string[] = [];

                for (let i = 0; i < input.length; i++) {
                    if (
                        !Object.prototype.hasOwnProperty.call(
                            input,
                            i,
                        )
                    ) {
                        return invalidData();
                    }

                    items.push(
                        serialize(input[i], depth + 1),
                    );
                }

                return "[" + items.join(",") + "]";
            }

            const prototype = Object.getPrototypeOf(input);

            if (
                prototype !== Object.prototype &&
                prototype !== null
            ) {
                return invalidData();
            }

            if (
                Object.getOwnPropertySymbols(input).length > 0
            ) {
                return invalidData();
            }

            const record = input as Record<string, unknown>;

            const fields = Object.keys(record)
                .sort()
                .map((key) => {
                    const descriptor =
                        Object.getOwnPropertyDescriptor(
                            record,
                            key,
                        );

                    if (
                        !descriptor ||
                        !("value" in descriptor)
                    ) {
                        return invalidData();
                    }

                    return (
                        JSON.stringify(key) +
                        ":" +
                        serialize(
                            descriptor.value,
                            depth + 1,
                        )
                    );
                });

            return "{" + fields.join(",") + "}";
        } finally {
            active.delete(input);
        }
    }

    return serialize(value, 0);
}
