import { MigrationInterface, QueryRunner } from "typeorm";

export class RefreshToken1796802196500 implements MigrationInterface {
    name = 'RefreshToken1796802196500'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`refresh_tokens\` (\`id\` bigint NOT NULL AUTO_INCREMENT, \`session_id\` char(36) NOT NULL, \`token_hash\` char(64) NOT NULL, \`expires_at\` datetime(3) NOT NULL, \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), \`used_at\` datetime(3) NULL, \`revoked_at\` datetime(3) NULL, \`user_id\` int NOT NULL, INDEX \`IDX_refresh_tokens_expires_at\` (\`expires_at\`), INDEX \`IDX_refresh_tokens_user_id\` (\`user_id\`), INDEX \`IDX_refresh_tokens_session_id\` (\`session_id\`), UNIQUE INDEX \`UQ_refresh_tokens_token_hash\` (\`token_hash\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`refresh_tokens\` ADD CONSTRAINT \`FK_3ddc983c5f7bcf132fd8732c3f4\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`refresh_tokens\` DROP FOREIGN KEY \`FK_3ddc983c5f7bcf132fd8732c3f4\``);
        await queryRunner.query(`DROP INDEX \`UQ_refresh_tokens_token_hash\` ON \`refresh_tokens\``);
        await queryRunner.query(`DROP INDEX \`IDX_refresh_tokens_session_id\` ON \`refresh_tokens\``);
        await queryRunner.query(`DROP INDEX \`IDX_refresh_tokens_user_id\` ON \`refresh_tokens\``);
        await queryRunner.query(`DROP INDEX \`IDX_refresh_tokens_expires_at\` ON \`refresh_tokens\``);
        await queryRunner.query(`DROP TABLE \`refresh_tokens\``);
    }

}
