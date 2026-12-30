import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class AiHobbyAnalysisCache1797129582176 implements MigrationInterface {
    name = "AiHobbyAnalysisCache1797129582176";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE ai_hobby_analysis_cache (
                user_id INT NOT NULL,
                analysis_type ENUM(
                    'Deep Digger',
                    'Explorer',
                    'Connector',
                    'Achiever',
                    'Healing'
                ) NOT NULL,
                description TEXT NOT NULL,
                source_hash CHAR(64) NOT NULL,
                source_revision BIGINT UNSIGNED NOT NULL,
                cache_hash CHAR(64) NOT NULL,
                model VARCHAR(100) NOT NULL,
                sampled_record_count INT UNSIGNED NOT NULL,
                generated_at DATETIME(3) NOT NULL,
                expires_at DATETIME(3) NOT NULL,

                PRIMARY KEY (user_id),

                INDEX IDX_ai_analysis_cache_expires_at (
                    expires_at
                ),

                CONSTRAINT FK_ai_analysis_cache_user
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
            DROP TABLE ai_hobby_analysis_cache
        `);
    }
}