import {
    MigrationInterface,
    QueryRunner,
} from "typeorm";

export class AiHobbyDataRevision1797129850135 implements MigrationInterface {
    name = "AiHobbyDataRevision1797129850135";

    public async up(
        queryRunner: QueryRunner,
    ): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE ai_hobby_data_revisions (
                user_id INT NOT NULL,
                revision BIGINT UNSIGNED
                    NOT NULL DEFAULT 0,
                updated_at DATETIME(3)
                    NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                    ON UPDATE CURRENT_TIMESTAMP(3),

                PRIMARY KEY (user_id),

                CONSTRAINT FK_ai_hobby_data_revision_user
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
            DROP TABLE ai_hobby_data_revisions
        `);
    }
}