import type {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class RateLimitCounters1797411538895
    implements MigrationInterface
{
    name = "RateLimitCounters1797411538895";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(
            "CREATE TABLE `rate_limit_counters` (\n    `id` bigint UNSIGNED NOT NULL AUTO_INCREMENT,\n    `scope` varchar(32) NOT NULL,\n    `subject_hash` char(64) NOT NULL,\n    `window_start` bigint UNSIGNED NOT NULL,\n    `request_count` int UNSIGNED NOT NULL DEFAULT 0,\n    `expires_at` datetime(3) NOT NULL,\n    PRIMARY KEY (`id`),\n    UNIQUE KEY `UQ_rate_limit_scope_subject_window`\n        (`scope`, `subject_hash`, `window_start`),\n    KEY `IDX_rate_limit_expires_at` (`expires_at`)\n) ENGINE=InnoDB",
        );
    }

    public async down(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(
            "DROP TABLE `rate_limit_counters`",
        );
    }
}
