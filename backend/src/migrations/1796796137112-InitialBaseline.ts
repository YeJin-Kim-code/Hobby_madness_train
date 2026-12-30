import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialBaseline1796796137112 implements MigrationInterface {
  name = "InitialBaseline1796796137112";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("CREATE TABLE `users` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `email` varchar(255) NOT NULL,\n  `password` varchar(255) NOT NULL,\n  `nickname` varchar(255) NOT NULL,\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  PRIMARY KEY (`id`),\n  UNIQUE KEY `IDX_97672ac88f789774dd47f7c8be` (`email`),\n  UNIQUE KEY `IDX_ad02a1be8707004cb805a4b502` (`nickname`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");

    await queryRunner.query("CREATE TABLE `hobbies` (\n  `id` bigint NOT NULL AUTO_INCREMENT,\n  `name` varchar(50) NOT NULL,\n  `description` varchar(255) DEFAULT NULL,\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),\n  PRIMARY KEY (`id`),\n  UNIQUE KEY `IDX_03578b23a39c229ca1f61b3346` (`name`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");

    await queryRunner.query("CREATE TABLE `user_hobbies` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `is_pinned` tinyint NOT NULL DEFAULT '1',\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  `user_id` int DEFAULT NULL,\n  `hobby_id` bigint DEFAULT NULL,\n  PRIMARY KEY (`id`),\n  KEY `FK_3d8a2d6d51c448b8fe5b12570ef` (`user_id`),\n  KEY `FK_1c7d134fb4dc926ae7b56753744` (`hobby_id`),\n  CONSTRAINT `FK_1c7d134fb4dc926ae7b56753744` FOREIGN KEY (`hobby_id`) REFERENCES `hobbies` (`id`),\n  CONSTRAINT `FK_3d8a2d6d51c448b8fe5b12570ef` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");

    await queryRunner.query("CREATE TABLE `hobby_records` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `title` varchar(255) NOT NULL,\n  `content` text NOT NULL,\n  `activity_date` date NOT NULL,\n  `goal_achieved` tinyint NOT NULL DEFAULT '0',\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),\n  `user_id` int DEFAULT NULL,\n  `hobby_id` bigint DEFAULT NULL,\n  PRIMARY KEY (`id`),\n  KEY `FK_bcf0167093171ecc9b49d335125` (`user_id`),\n  KEY `FK_ce9669b14f31759d00e96b77b8f` (`hobby_id`),\n  CONSTRAINT `FK_bcf0167093171ecc9b49d335125` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),\n  CONSTRAINT `FK_ce9669b14f31759d00e96b77b8f` FOREIGN KEY (`hobby_id`) REFERENCES `hobbies` (`id`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");

    await queryRunner.query("CREATE TABLE `posts` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `title` varchar(255) NOT NULL,\n  `content` text NOT NULL,\n  `ai_summary` text,\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),\n  `user_id` int NOT NULL,\n  `hobby_id` bigint NOT NULL,\n  PRIMARY KEY (`id`),\n  KEY `FK_c4f9a7bd77b489e711277ee5986` (`user_id`),\n  KEY `FK_6bd51179cc71caf61d7bf752369` (`hobby_id`),\n  CONSTRAINT `FK_6bd51179cc71caf61d7bf752369` FOREIGN KEY (`hobby_id`) REFERENCES `hobbies` (`id`) ON DELETE CASCADE,\n  CONSTRAINT `FK_c4f9a7bd77b489e711277ee5986` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");

    await queryRunner.query("CREATE TABLE `comments` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `content` text NOT NULL,\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),\n  `user_id` int NOT NULL,\n  `post_id` int NOT NULL,\n  PRIMARY KEY (`id`),\n  KEY `FK_4c675567d2a58f0b07cef09c13d` (`user_id`),\n  KEY `FK_259bf9825d9d198608d1b46b0b5` (`post_id`),\n  CONSTRAINT `FK_259bf9825d9d198608d1b46b0b5` FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE,\n  CONSTRAINT `FK_4c675567d2a58f0b07cef09c13d` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");

    await queryRunner.query("CREATE TABLE `stamps` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `stampType` enum('RECORD_CREATED','GOAL_ACHIEVED') NOT NULL DEFAULT 'RECORD_CREATED',\n  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),\n  `user_id` int NOT NULL,\n  `hobby_id` bigint NOT NULL,\n  `record_id` int NOT NULL,\n  PRIMARY KEY (`id`),\n  KEY `FK_02ecaabf084c3c97804612f121c` (`user_id`),\n  KEY `FK_f365380d618f485579211ff9a04` (`hobby_id`),\n  KEY `FK_255e7779e6b595a5968f3fa2819` (`record_id`),\n  CONSTRAINT `FK_02ecaabf084c3c97804612f121c` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,\n  CONSTRAINT `FK_255e7779e6b595a5968f3fa2819` FOREIGN KEY (`record_id`) REFERENCES `hobby_records` (`id`) ON DELETE CASCADE,\n  CONSTRAINT `FK_f365380d618f485579211ff9a04` FOREIGN KEY (`hobby_id`) REFERENCES `hobbies` (`id`) ON DELETE CASCADE\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE `stamps`");
    await queryRunner.query("DROP TABLE `comments`");
    await queryRunner.query("DROP TABLE `posts`");
    await queryRunner.query("DROP TABLE `hobby_records`");
    await queryRunner.query("DROP TABLE `user_hobbies`");
    await queryRunner.query("DROP TABLE `hobbies`");
    await queryRunner.query("DROP TABLE `users`");
  }
}
