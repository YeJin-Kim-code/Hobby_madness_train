import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class AiRequestLock1797129819225 implements MigrationInterface {
    name = "AiRequestLock1797129819225";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE ai_request_locks (
                lock_key VARCHAR(128) NOT NULL,
                owner_token CHAR(36) NOT NULL,
                acquired_at DATETIME(3) NOT NULL,
                expires_at DATETIME(3) NOT NULL,

                PRIMARY KEY (lock_key),

                INDEX IDX_ai_request_locks_expires_at (
                    expires_at
                )
            ) ENGINE=InnoDB
        `);
    }

    public async down(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            DROP TABLE ai_request_locks
        `);
    }
}