import { SafeTypeOrmLogger } from "../utils/typeorm-logger";
import "reflect-metadata";
import { DataSource } from "typeorm";
import dotenv from "dotenv";
import path from "node:path";
import { resolveDatabaseTls } from "./database-tls";

dotenv.config({ quiet: true });

const host = process.env.DB_HOST;
const portValue = process.env.DB_PORT;
const username = process.env.DB_USERNAME;
const password = process.env.DB_PASSWORD;
const database = process.env.DB_DATABASE;

if (!host || !portValue || !username || !password || !database) {
  throw new Error("Database environment variables are missing");
}

if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  throw new Error("Local migration database required");
}

if (![
  "hobbystamp",
  "hobbystamp_restore_st065",
  "hobbystamp_migration_st070",
].includes(database)) {
  throw new Error("Migration database is not allowed");
}

const port = Number(portValue);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid database port");
}

const ssl = resolveDatabaseTls(host);

const migrationDataSource = new DataSource({
  type: "mysql",
  host,
  port,
  username,
  password,
  database,

  ...(ssl ? { ssl } : {}),

  synchronize: false,
  migrationsRun: false,
  dropSchema: false,
  logger: new SafeTypeOrmLogger(),
  logging: false,

  entities: [
    path.join(__dirname, "../entities/*.entity.js"),
  ],

  migrations: [
    path.join(__dirname, "../migrations/*.js"),
  ],

  migrationsTableName: "migrations",
});

export default migrationDataSource;