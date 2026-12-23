import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class AiGlobalDailyUsage1797129781071 implements MigrationInterface {
    name = "AiGlobalDailyUsage1797129781071";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE ai_global_daily_usage (
                usage_date DATE NOT NULL,
                request_count INT UNSIGNED
                    NOT NULL DEFAULT 0,
                created_at DATETIME(3)
                    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                updated_at DATETIME(3)
                    NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                    ON UPDATE CURRENT_TIMESTAMP(3),

                PRIMARY KEY (usage_date)
            ) ENGINE=InnoDB
        `);
    }

    public async down(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            DROP TABLE ai_global_daily_usage
        `);
    }
}