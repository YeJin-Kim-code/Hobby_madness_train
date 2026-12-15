import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class IdempotencyRecords1797316991996 implements MigrationInterface {
    name = "IdempotencyRecords1797316991996";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE idempotency_records (
                id BIGINT NOT NULL AUTO_INCREMENT,
                user_id INT NOT NULL,
                api_scope VARCHAR(64) NOT NULL,
                idempotency_key VARCHAR(36) NOT NULL,
                request_fingerprint CHAR(64) NOT NULL,

                status ENUM(
                    'PROCESSING',
                    'COMPLETED',
                    'FAILED'
                ) NOT NULL DEFAULT 'PROCESSING',

                response_status_code SMALLINT UNSIGNED NULL,
                response_body JSON NULL,

                owner_token CHAR(36) NULL,
                lease_expires_at DATETIME(3) NULL,

                created_at DATETIME(3) NOT NULL,
                updated_at DATETIME(3) NOT NULL,
                expires_at DATETIME(3) NOT NULL,

                PRIMARY KEY (id),

                CONSTRAINT UQ_idempotency_scope
                    UNIQUE (
                        user_id,
                        api_scope,
                        idempotency_key
                    ),

                INDEX IDX_idempotency_expires_at (
                    expires_at
                ),

                CONSTRAINT FK_idempotency_user
                    FOREIGN KEY (user_id)
                    REFERENCES users (id)
                    ON DELETE CASCADE
                    ON UPDATE NO ACTION
            ) ENGINE=InnoDB
        `);
    }

    public async down(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            DROP TABLE idempotency_records
        `);
    }
}
