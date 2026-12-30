import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DataSource, QueryRunner } from "typeorm";

const requireCompiled = createRequire(path.resolve("package.json"));

const { withDatabaseMigrationLock } = requireCompiled(
  path.resolve("dist/config/deployment-migration-runner.js"),
) as typeof import("../../../src/config/deployment-migration-runner");

const lockName = "hobbystamp:test:migration-lock";

interface Options {
  acquired?: number | string | null;
  acquisitionError?: boolean;
  wrongOwner?: boolean;
  sessionChange?: boolean;
  operationError?: boolean;
  operationDisconnect?: boolean;
  releaseResult?: number;
  releaseError?: boolean;
  retainLock?: boolean;
  runnerReleaseError?: boolean;
  sourceDestroyError?: boolean;
}

function scenario(options: Options = {}) {
  const state = {
    session: "41",
    owner: null as string | null,
    disconnected: false,
    acquisitions: 0,
    releases: 0,
    executions: 0,
    runnerCleanups: 0,
    sourceCleanups: 0,
    physicalDiscards: 0,
  };

  function connectionLost() {
    return Object.assign(
      new Error("Synthetic connection lost"),
      { code: "PROTOCOL_CONNECTION_LOST" },
    );
  }

  const physical = {
    destroy() {
      state.physicalDiscards++;
      state.disconnected = true;
      state.owner = null;
    },
  };

  const runner = {
    databaseConnection: physical,

    async connect() {
      return physical;
    },

    async query(sql: string, parameters?: unknown[]) {
      const normalized = sql.toUpperCase();

      if (state.disconnected) {
        throw connectionLost();
      }

      if (normalized.includes("GET_LOCK(")) {
        state.acquisitions++;
        expect(parameters).toEqual([lockName, 10]);

        if (options.acquisitionError) {
          state.disconnected = true;
          throw connectionLost();
        }

        const value = options.acquired === undefined
          ? 1
          : options.acquired;

        if (value === 1 || value === "1") {
          state.owner = options.wrongOwner
            ? "99"
            : state.session;
        }

        return [{ acquired: value }];
      }

      if (normalized.includes("RELEASE_LOCK(")) {
        state.releases++;
        expect(parameters).toEqual([lockName]);

        if (options.releaseError) {
          state.disconnected = true;
          state.owner = null;
          throw connectionLost();
        }

        const value = options.releaseResult ?? 1;

        if (value === 1 && !options.retainLock) {
          state.owner = null;
        }

        return [{ released: value }];
      }

      if (
        normalized.includes("CONNECTION_ID(") ||
        normalized.includes("IS_USED_LOCK(")
      ) {
        return [{
          session_id: state.session,
          lock_owner: state.owner,
        }];
      }

      if (normalized.includes("IS_FREE_LOCK(")) {
        return [{
          lockFree: state.owner === null ? 1 : 0,
          lock_free: state.owner === null ? 1 : 0,
        }];
      }

      throw new Error("Unexpected synthetic SQL");
    },

    async release() {
      state.runnerCleanups++;

      if (options.runnerReleaseError) {
        throw new Error("Synthetic runner cleanup failure");
      }
    },
  };

  const source = {
    isInitialized: false,

    async initialize(): Promise<void> {
      source.isInitialized = true;
    },

    createQueryRunner() {
      return runner;
    },

    async destroy() {
      state.sourceCleanups++;
      source.isInitialized = false;

      if (options.sourceDestroyError) {
        throw new Error("Synthetic data source cleanup failure");
      }
    },
  };

  async function operation(
    actual: QueryRunner,
    verify: () => Promise<void>,
  ): Promise<void> {
    expect(actual).toBe(runner);
    await verify();

    if (options.sessionChange) {
      state.session = "42";
      await verify();
    }

    state.executions++;

    if (options.operationDisconnect) {
      state.disconnected = true;
      state.owner = null;
      await verify();
    }

    if (options.operationError) {
      throw new Error("Migration execution failed");
    }
  }

  return {
    state,
    execute: () => withDatabaseMigrationLock(
      source as unknown as DataSource,
      lockName,
      operation,
    ),
  };
}

describe("deployment migration advisory lock", () => {
  it("normal lock lifecycle", async () => {
    const s = scenario();

    await s.execute();

    expect(s.state.executions).toBe(1);
    expect(s.state.acquisitions).toBe(1);
    expect(s.state.releases).toBe(1);
    expect(s.state.owner).toBeNull();
    expect(s.state.runnerCleanups).toBe(1);
    expect(s.state.sourceCleanups).toBe(1);
  });

  it("string acquisition result", async () => {
    const s = scenario({ acquired: "1" });

    await s.execute();

    expect(s.state.executions).toBe(1);
    expect(s.state.owner).toBeNull();
  });

  it("subsequent session acquisition", async () => {
    const s = scenario();

    await s.execute();

    expect(s.state.owner).toBeNull();
    s.state.session = "42";

    await s.execute();

    expect(s.state.executions).toBe(2);
    expect(s.state.acquisitions).toBe(2);
    expect(s.state.releases).toBe(2);
    expect(s.state.owner).toBeNull();
  });

  const acquisitionFailures: Array<[string, Options]> = [
    ["acquisition timeout", { acquired: 0 }],
    ["NULL acquisition", { acquired: null }],
    ["invalid acquisition result", { acquired: 2 }],
    ["acquisition connection failure", { acquisitionError: true }],
    ["wrong lock owner", { wrongOwner: true }],
    ["changed database session", { sessionChange: true }],
  ];

  for (const [name, options] of acquisitionFailures) {
    it(name, async () => {
      const s = scenario(options);

      await expect(s.execute()).rejects.toThrow();
      expect(s.state.executions).toBe(0);
      expect(s.state.acquisitions).toBe(1);
    });
  }

  it("releases lock after migration failure", async () => {
    const s = scenario({ operationError: true });

    await expect(s.execute()).rejects.toThrow();

    expect(s.state.executions).toBe(1);
    expect(s.state.owner).toBeNull();
    expect(s.state.acquisitions).toBe(1);
  });

  const executionFailures: Array<[string, Options]> = [
    ["connection loss during migration", { operationDisconnect: true }],
    ["rejected lock release", { releaseResult: 0 }],
    ["release connection failure", { releaseError: true }],
    ["lock retained after release", { retainLock: true }],
    ["query runner cleanup failure", { runnerReleaseError: true }],
    ["data source cleanup failure", { sourceDestroyError: true }],
  ];

  for (const [name, options] of executionFailures) {
    it(name, async () => {
      const s = scenario(options);

      await expect(s.execute()).rejects.toThrow();
      expect(s.state.executions).toBe(1);
      expect(s.state.acquisitions).toBe(1);
    });
  }

  it("preserves the primary failure without retry", async () => {
    const s = scenario({
      operationError: true,
      releaseError: true,
    });

    await expect(s.execute()).rejects.toThrow(
      "Migration execution failed",
    );

    expect(s.state.acquisitions).toBe(1);
    expect(s.state.executions).toBe(1);
  });
});
