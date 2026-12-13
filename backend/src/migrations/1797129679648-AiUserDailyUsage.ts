import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class AiUserDailyUsage1797129679648 implements MigrationInterface {
    name = "AiUserDailyUsage1797129679648";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE ai_user_daily_usage (
                user_id INT NOT NULL,
                usage_date DATE NOT NULL,
                operation ENUM(
                    'POST_SUMMARY',
                    'HOBBY_ANALYSIS'
                ) NOT NULL,
                request_count INT UNSIGNED
                    NOT NULL DEFAULT 0,
                created_at DATETIME(3)
                    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                updated_at DATETIME(3)
                    NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                    ON UPDATE CURRENT_TIMESTAMP(3),

                PRIMARY KEY (
                    user_id,
                    usage_date,
                    operation
                ),

                INDEX IDX_ai_user_daily_usage_date (
                    usage_date
                ),

                CONSTRAINT FK_ai_user_daily_usage_user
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
            DROP TABLE ai_user_daily_usage
        `);
    }
}