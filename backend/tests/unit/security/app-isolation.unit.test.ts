import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  loadTestEnvironment,
  parseTestEnvironment,
  resolveTestDatabaseCaPath
} from "../../setup/test-env.setup";

const appSource = readFileSync(
  resolve(process.cwd(), "src/app.ts"),
  "utf8"
);

const serverSource = readFileSync(
  resolve(process.cwd(), "src/server.ts"),
  "utf8"
);

describe("Express app and server isolation", () => {
  it("exports the Express application", () => {
    expect(appSource).toMatch(
      /export\s+default\s+app\b/
    );
  });

  it("does not start a listener in app.ts", () => {
    expect(appSource).not.toMatch(
      /\.listen\s*\(/
    );
  });

  it("does not initialize a database in app.ts", () => {
    expect(appSource).not.toMatch(
      /\.initialize\s*\(/
    );
  });

  it("keeps listener startup in server.ts", () => {
    expect(serverSource).toMatch(
      /\.listen\s*\(/
    );
  });

  it("keeps database startup in server.ts", () => {
    expect(serverSource).toMatch(
      /\.initialize\s*\(/
    );
  });

  it("imports the compiled app without startup side effects", () => {
    const raw = loadTestEnvironment();

    const config = parseTestEnvironment(raw);

    const script = [
      'const assert = require("node:assert/strict");',
      'const net = require("node:net");',
      'const tls = require("node:tls");',
      'const http = require("node:http");',
      'const https = require("node:https");',
      'const dotenv = require("dotenv");',
      'const { DataSource } = require("typeorm");',
      'const calls = [];',

      'function blocked(name) {',
      '  return function () {',
      '    calls.push(name);',
      '    throw new Error("Blocked side effect: " + name);',
      '  };',
      '}',

      'dotenv.config = () => ({ parsed: {} });',
      'net.Server.prototype.listen = blocked("listen");',
      'net.Socket.prototype.connect = blocked("socket.connect");',
      'tls.connect = blocked("tls.connect");',
      'http.request = blocked("http.request");',
      'https.request = blocked("https.request");',
      'global.fetch = blocked("fetch");',
      'global.setInterval = blocked("setInterval");',
      'DataSource.prototype.initialize = blocked("db.initialize");',

      'const app = require("./dist/app.js").default;',
      'assert.equal(typeof app, "function");',
      'assert.equal(typeof app.use, "function");',
      'assert.equal(typeof app.handle, "function");',
      'assert.equal(calls.length, 0);',
      'console.log("APP_ISOLATION_PASS");'
    ].join("\n");

    const childEnv: NodeJS.ProcessEnv = {};

    for (const key of [
      "SystemRoot",
      "WINDIR",
      "PATH",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA"
    ]) {
      const value = process.env[key];

      if (value !== undefined) {
        childEnv[key] = value;
      }
    }

    Object.assign(childEnv, {
      NODE_ENV: "test",
      DB_HOST: config.TEST_DB_HOST,
      DB_PORT: config.TEST_DB_PORT,
      DB_DATABASE: config.TEST_DB_DATABASE,
      DB_USERNAME: config.TEST_DB_USERNAME,
      DB_USER: config.TEST_DB_USERNAME,
      DB_PASSWORD: config.TEST_DB_PASSWORD,
      DB_SSL_CA_PATH: resolveTestDatabaseCaPath(raw),
      JWT_SECRET: config.TEST_JWT_SECRET,
      JWT_ISSUER: "hobbystamp-isolation-test",
      JWT_AUDIENCE: "hobbystamp-test-client",
      ACCESS_TOKEN_TTL_SECONDS: "900",
      REFRESH_TOKEN_TTL_SECONDS: "604800",
      FRONTEND_URL: "http://localhost:5173",
      AI_ENABLED: "false",
      LOG_LEVEL: "silent",
      DOTENV_CONFIG_QUIET: "true",
      NO_COLOR: "1"
    });

    const result = spawnSync(
      process.execPath,
      ["-e", script],
      {
        cwd: process.cwd(),
        env: childEnv,
        encoding: "utf8",
        timeout: 10000,
        windowsHide: true
      }
    );

    if (
      result.error ||
      result.status !== 0 ||
      !result.stdout.includes("APP_ISOLATION_PASS")
    ) {
      const diagnostics = [
        result.stdout,
        result.stderr
      ].join("\n")
        .split(config.TEST_DB_PASSWORD)
        .join("[REDACTED]")
        .split(config.TEST_JWT_SECRET)
        .join("[REDACTED]");

      throw new Error(
        "App isolation verification failed:\n" +
        diagnostics
      );
    }

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "APP_ISOLATION_PASS"
    );
  });
});
