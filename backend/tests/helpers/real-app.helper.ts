import { loadTestEnvironment, resolveTestDatabaseCaPath } from "../setup/test-env.setup";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll
} from "vitest";

import type { DataSource } from "typeorm";
import type { Application } from "express";

import {
  parseTestEnvironment
} from "../setup/test-env.setup";

import {
  initializeSafeTestDatabase
} from "../setup/test-db-safety.setup";

import {
  createTestLifecycle
} from "../setup/test-lifecycle.setup";

import {
  createHttpTestClient
} from "./http-client.helper";

export function useRealTestApplication() {
  const lifecycle = createTestLifecycle();

  const loadCompiled = createRequire(
    path.resolve("package.json")
  );

  let source: DataSource | undefined;
  let app: Application | undefined;
  let originalEnv: NodeJS.ProcessEnv | undefined;

  beforeAll(async () => {
    if (process.env.NODE_ENV !== "test") {
      throw new Error("Test environment required");
    }

    const nativeDotenv: typeof import("dotenv") =
      loadCompiled("dotenv");

    const raw = loadTestEnvironment();

    const config = parseTestEnvironment(raw);

    originalEnv = { ...process.env };

    const preserved: NodeJS.ProcessEnv = {};

    for (const key of [
      "PATH",
      "SystemRoot",
      "SYSTEMROOT",
      "WINDIR",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
      "COMSPEC"
    ]) {
      const value = process.env[key];

      if (value !== undefined) {
        preserved[key] = value;
      }
    }

    process.env = {
      ...preserved,
      ...raw,
      ...(originalEnv.CI === "true"
        ? { CI: "true" }
        : originalEnv.TEST_ENV_FILE !== undefined
          ? { TEST_ENV_FILE: originalEnv.TEST_ENV_FILE }
          : {}),
      NODE_ENV: "test",
      DB_HOST: config.TEST_DB_HOST,
      DB_PORT: config.TEST_DB_PORT,
      DB_DATABASE: config.TEST_DB_DATABASE,
      DB_USERNAME: config.TEST_DB_USERNAME,
      DB_USER: config.TEST_DB_USERNAME,
      DB_PASSWORD: config.TEST_DB_PASSWORD,
      DB_SSL_CA_PATH: resolveTestDatabaseCaPath(raw),
      JWT_SECRET: config.TEST_JWT_SECRET,
      JWT_ISSUER: "hobbystamp-integration-test",
      JWT_AUDIENCE: "hobbystamp-test-client",
      ACCESS_TOKEN_TTL_SECONDS: "900",
      REFRESH_TOKEN_TTL_SECONDS: "604800",
      FRONTEND_URL: "http://localhost:5173",
      AI_ENABLED: "false",
      LOG_LEVEL: "silent",
      DOTENV_CONFIG_QUIET: "true",
      NO_COLOR: "1"
    };

    const originalDotenvConfig = nativeDotenv.config;

    try {
      await lifecycle.start();

      nativeDotenv.config = () => ({
        parsed: {}
      });

      const database: {
        AppDataSource: DataSource;
      } = loadCompiled(
        "./dist/config/data-source.js"
      );

      const applicationSource =
        database.AppDataSource;

      source = applicationSource;

      const entityDirectory =
        path.resolve("dist/entities");

      const entityFiles = fs.readdirSync(
        entityDirectory
      ).filter(
        name => name.endsWith(".entity.js")
      );

      if (entityFiles.length === 0) {
        throw new Error("Compiled entities missing");
      }

      const entityPaths = entityFiles.map(
        name => path.join(
          entityDirectory,
          name
        ).replace(/\\/g, "/")
      );

      applicationSource.setOptions({
        entities: entityPaths
      });

      console.log(
        "Compiled entity files:",
        entityPaths.length
      );

      await initializeSafeTestDatabase(
        applicationSource,
        raw
      );

      const tls = await applicationSource.query(
        "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
      );

      if (!tls[0]?.Value) {
        throw new Error(
          "Application database TLS required"
        );
      }

      if (!applicationSource.hasMetadata("User")) {
        throw new Error(
          "User entity metadata missing"
        );
      }

      console.log(
        "Loaded entity metadata:",
        applicationSource.entityMetadatas.length
      );

      const application: {
        default: Application;
      } = loadCompiled("./dist/app.js");

      const actualApp = application.default;

      if (
        typeof actualApp !== "function" ||
        typeof actualApp.use !== "function" ||
        typeof actualApp.set !== "function"
      ) {
        throw new Error(
          "Invalid Express application export"
        );
      }

      if (
        loadCompiled(
          "./dist/config/data-source.js"
        ).AppDataSource !== applicationSource
      ) {
        throw new Error(
          "Application DataSource identity mismatch"
        );
      }

      app = actualApp;

      console.log(
        "PASS: Real compiled Express application"
      );

      console.log(
        "PASS: Dedicated application database and TLS"
      );
    } finally {
      nativeDotenv.config = originalDotenvConfig;
    }
  }, 30000);

  beforeEach(async () => {
    await lifecycle.clean();
  }, 30000);

  afterEach(async () => {
    if (lifecycle.isReady()) {
      await lifecycle.clean();
    }
  }, 30000);

  afterAll(async () => {
    try {
      if (source?.isInitialized) {
        await source.destroy();
      }
    } finally {
      try {
        await lifecycle.close();
      } finally {
        if (originalEnv) {
          process.env = originalEnv;
        }
      }
    }

    console.log(
      "PASS: Application database lifecycle closed"
    );
  }, 30000);

  return {
    createClient() {
      if (!app) {
        throw new Error(
          "Test application not initialized"
        );
      }

      return createHttpTestClient(app);
    },

    getDataSource(): DataSource {
      if (!source?.isInitialized) {
        throw new Error(
          "Test database not initialized"
        );
      }

      return source;
    }
  };
}
