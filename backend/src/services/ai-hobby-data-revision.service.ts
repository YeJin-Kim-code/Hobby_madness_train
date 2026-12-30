import type { EntityManager } from "typeorm";

const MAX_REVISION =
    18_446_744_073_709_551_615n;

function validateUserId(
    userId: number,
): void {
    if (
        !Number.isSafeInteger(userId) ||
        userId < 1 ||
        userId > 2_147_483_647
    ) {
        throw new RangeError(
            "Invalid AI revision user ID.",
        );
    }
}

function validateTransaction(
    manager: EntityManager,
): void {
    if (
        manager.queryRunner?.isTransactionActive !== true
    ) {
        throw new Error(
            "AI revision operation requires an active transaction.",
        );
    }
}

function readRevision(
    result: unknown,
): string {
    if (
        !Array.isArray(result) ||
        result.length !== 1
    ) {
        throw new Error(
            "Invalid AI revision query result.",
        );
    }

    const row: unknown = result[0];

    if (
        typeof row !== "object" ||
        row === null ||
        !("revision" in row) ||
        typeof row.revision !== "string" ||
        !/^(0|[1-9]\d{0,19})$/.test(
            row.revision,
        ) ||
        BigInt(row.revision) > MAX_REVISION
    ) {
        throw new Error(
            "Invalid AI source revision.",
        );
    }

    return row.revision;
}

function getAffectedRows(
    result: unknown,
): number {
    if (
        typeof result !== "object" ||
        result === null ||
        !("affectedRows" in result) ||
        typeof result.affectedRows !== "number" ||
        !Number.isSafeInteger(result.affectedRows) ||
        result.affectedRows < 0
    ) {
        throw new Error(
            "Invalid AI revision update result.",
        );
    }

    return result.affectedRows;
}

export class AiHobbyDataRevisionService {
    async getOrInitializeForUpdate(
        manager: EntityManager,
        userId: number,
    ): Promise<string> {
        validateUserId(userId);
        validateTransaction(manager);

        await manager.query(
            `
            INSERT INTO ai_hobby_data_revisions
                (user_id, revision)
            VALUES (?, 0)
            ON DUPLICATE KEY UPDATE
                user_id = user_id
            `,
            [userId],
        );

        const result: unknown =
            await manager.query(
                `
                SELECT CAST(
                    revision AS CHAR
                ) AS revision
                FROM ai_hobby_data_revisions
                WHERE user_id = ?
                FOR UPDATE
                `,
                [userId],
            );

        return readRevision(result);
    }

    async increment(
        manager: EntityManager,
        userId: number,
    ): Promise<string> {
        const previousRevision =
            await this.getOrInitializeForUpdate(
                manager,
                userId,
            );

        if (
            BigInt(previousRevision) >= MAX_REVISION
        ) {
            throw new RangeError(
                "AI source revision limit reached.",
            );
        }

        const result: unknown =
            await manager.query(
                `
                UPDATE ai_hobby_data_revisions
                SET revision = revision + 1
                WHERE user_id = ?
                  AND revision = ?
                `,
                [
                    userId,
                    previousRevision,
                ],
            );

        if (getAffectedRows(result) !== 1) {
            throw new Error(
                "AI source revision update failed.",
            );
        }

        return (
            BigInt(previousRevision) + 1n
        ).toString();
    }
}