import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class PostAiCacheMetadata1797129344744 implements MigrationInterface {
    name = "PostAiCacheMetadata1797129344744";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE posts
                ADD COLUMN ai_summary_source_hash
                    CHAR(64) NULL,
                ADD COLUMN ai_summary_cache_hash
                    CHAR(64) NULL,
                ADD COLUMN ai_summary_model
                    VARCHAR(100) NULL,
                ADD COLUMN ai_summary_generated_at
                    DATETIME(3) NULL,
                ADD COLUMN ai_summary_expires_at
                    DATETIME(3) NULL
        `);
    }

    public async down(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE posts
                DROP COLUMN ai_summary_expires_at,
                DROP COLUMN ai_summary_generated_at,
                DROP COLUMN ai_summary_model,
                DROP COLUMN ai_summary_cache_hash,
                DROP COLUMN ai_summary_source_hash
        `);
    }
}