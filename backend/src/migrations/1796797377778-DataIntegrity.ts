import { MigrationInterface, QueryRunner } from "typeorm";

export class DataIntegrity1796797377778 implements MigrationInterface {
    name = 'DataIntegrity1796797377778'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`hobby_records\` DROP FOREIGN KEY \`FK_bcf0167093171ecc9b49d335125\``);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` DROP FOREIGN KEY \`FK_ce9669b14f31759d00e96b77b8f\``);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` DROP FOREIGN KEY \`FK_1c7d134fb4dc926ae7b56753744\``);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` DROP FOREIGN KEY \`FK_3d8a2d6d51c448b8fe5b12570ef\``);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` CHANGE \`user_id\` \`user_id\` int NOT NULL`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` CHANGE \`hobby_id\` \`hobby_id\` bigint NOT NULL`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` CHANGE \`user_id\` \`user_id\` int NOT NULL`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` CHANGE \`hobby_id\` \`hobby_id\` bigint NOT NULL`);
        await queryRunner.query(`ALTER TABLE \`stamps\` DROP FOREIGN KEY \`FK_255e7779e6b595a5968f3fa2819\``);
        await queryRunner.query("ALTER TABLE `stamps` DROP INDEX `FK_255e7779e6b595a5968f3fa2819`");
        await queryRunner.query(`CREATE UNIQUE INDEX \`UQ_user_hobbies_user_hobby\` ON \`user_hobbies\` (\`user_id\`, \`hobby_id\`)`);
        await queryRunner.query(`CREATE UNIQUE INDEX \`UQ_stamps_record\` ON \`stamps\` (\`record_id\`)`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` ADD CONSTRAINT \`FK_bcf0167093171ecc9b49d335125\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` ADD CONSTRAINT \`FK_ce9669b14f31759d00e96b77b8f\` FOREIGN KEY (\`hobby_id\`) REFERENCES \`hobbies\`(\`id\`) ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` ADD CONSTRAINT \`FK_3d8a2d6d51c448b8fe5b12570ef\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` ADD CONSTRAINT \`FK_1c7d134fb4dc926ae7b56753744\` FOREIGN KEY (\`hobby_id\`) REFERENCES \`hobbies\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`stamps\` ADD CONSTRAINT \`FK_255e7779e6b595a5968f3fa2819\` FOREIGN KEY (\`record_id\`) REFERENCES \`hobby_records\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query("ALTER TABLE `user_hobbies` ADD CONSTRAINT `CHK_user_hobbies_is_pinned` CHECK (`is_pinned` IN (0, 1))");
        await queryRunner.query("ALTER TABLE `hobby_records` ADD CONSTRAINT `CHK_hobby_records_goal_achieved` CHECK (`goal_achieved` IN (0, 1))");
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("ALTER TABLE `hobby_records` DROP CHECK `CHK_hobby_records_goal_achieved`");
        await queryRunner.query("ALTER TABLE `user_hobbies` DROP CHECK `CHK_user_hobbies_is_pinned`");
        await queryRunner.query(`ALTER TABLE \`stamps\` DROP FOREIGN KEY \`FK_255e7779e6b595a5968f3fa2819\``);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` DROP FOREIGN KEY \`FK_1c7d134fb4dc926ae7b56753744\``);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` DROP FOREIGN KEY \`FK_3d8a2d6d51c448b8fe5b12570ef\``);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` DROP FOREIGN KEY \`FK_ce9669b14f31759d00e96b77b8f\``);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` DROP FOREIGN KEY \`FK_bcf0167093171ecc9b49d335125\``);
        await queryRunner.query(`DROP INDEX \`UQ_stamps_record\` ON \`stamps\``);
        await queryRunner.query(`DROP INDEX \`UQ_user_hobbies_user_hobby\` ON \`user_hobbies\``);
        await queryRunner.query("CREATE INDEX `FK_255e7779e6b595a5968f3fa2819` ON `stamps` (`record_id`)");
        await queryRunner.query(`ALTER TABLE \`stamps\` ADD CONSTRAINT \`FK_255e7779e6b595a5968f3fa2819\` FOREIGN KEY (\`record_id\`) REFERENCES \`hobby_records\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` CHANGE \`hobby_id\` \`hobby_id\` bigint NULL`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` CHANGE \`user_id\` \`user_id\` int NULL`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` CHANGE \`hobby_id\` \`hobby_id\` bigint NULL`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` CHANGE \`user_id\` \`user_id\` int NULL`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` ADD CONSTRAINT \`FK_3d8a2d6d51c448b8fe5b12570ef\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`user_hobbies\` ADD CONSTRAINT \`FK_1c7d134fb4dc926ae7b56753744\` FOREIGN KEY (\`hobby_id\`) REFERENCES \`hobbies\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` ADD CONSTRAINT \`FK_ce9669b14f31759d00e96b77b8f\` FOREIGN KEY (\`hobby_id\`) REFERENCES \`hobbies\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`hobby_records\` ADD CONSTRAINT \`FK_bcf0167093171ecc9b49d335125\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

}
