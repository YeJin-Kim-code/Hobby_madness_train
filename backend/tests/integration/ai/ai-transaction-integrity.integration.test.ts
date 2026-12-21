import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";

import { useRealTestApplication } from "../../helpers/real-app.helper";
import { withMockAi } from "../../helpers/real-ai.helper";
import { createAiProviderMock } from "../../helpers/ai-fault.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";


import { vi } from "vitest";
import type { DataSource } from "typeorm";

const INJECTED_FAILURE =
  "ST778_PRIVATE_TRANSACTION_FAILURE_MARKER";

const ALTERNATIVE_MODEL =
  "st778-alternative-test-model";

function normalizeSql(sql: string) {
  return sql.replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function writeTarget(sql: string) {
  const normalized = normalizeSql(sql);

  const match = normalized.match(
    /^(?:insert(?: ignore)? into|update|replace into)\s+([a-z0-9_]+)\b/
  );

  return match?.[1];
}

async function failBeforeCommit<T>(
  source: DataSource,
  requiredTables: string[],
  operation: () => Promise<T>,
  requiredSql?: string
): Promise<T> {
  expect(process.env.NODE_ENV).toBe("test");

  const database = await source.query(
    "SELECT DATABASE() AS database_name"
  );

  expect(database[0].database_name)
    .toBe("hobbystamp_test");

  const restore: Array<() => void> = [];

  let injected = 0;
  let rolledBack = 0;
  let observedWrites = 0;

  const originalCreateRunner =
    source.createQueryRunner.bind(source);

  const createRunnerSpy = vi.spyOn(
    source,
    "createQueryRunner"
  );

  restore.push(() => createRunnerSpy.mockRestore());

  createRunnerSpy.mockImplementation((...args) => {
    const runner = originalCreateRunner(...args);

    const writtenTables = new Set<string>();

    let runnerInjected = false;

    const originalQuery = runner.query.bind(runner);

    const originalCommit =
      runner.commitTransaction.bind(runner);

    const originalRollback =
      runner.rollbackTransaction.bind(runner);

    const querySpy = vi.spyOn(runner, "query");

    restore.push(() => querySpy.mockRestore());

    querySpy.mockImplementation(async (...queryArgs) => {
      const result = await originalQuery(...queryArgs);

      const sql = String(queryArgs[0]);

      const table = writeTarget(sql);

      if (
        runner.isTransactionActive &&
        table !== undefined &&
        requiredTables.includes(table) &&
        (
          requiredSql === undefined ||
          normalizeSql(sql).includes(requiredSql)
        )
      ) {
        writtenTables.add(table);
        observedWrites += 1;
      }

      return result;
    });

    const commitSpy = vi.spyOn(
      runner,
      "commitTransaction"
    );

    restore.push(() => commitSpy.mockRestore());

    commitSpy.mockImplementation(async () => {
      if (
        injected === 0 &&
        requiredTables.every(
          table => writtenTables.has(table)
        )
      ) {
        expect(runner.isTransactionActive).toBe(true);

        injected += 1;
        runnerInjected = true;

        throw new Error(INJECTED_FAILURE);
      }

      return originalCommit();
    });

    const rollbackSpy = vi.spyOn(
      runner,
      "rollbackTransaction"
    );

    restore.push(() => rollbackSpy.mockRestore());

    rollbackSpy.mockImplementation(async () => {
      const result = await originalRollback();

      if (runnerInjected) {
        rolledBack += 1;
      }

      return result;
    });

    return runner;
  });

  try {
    const result = await operation();

    expect(observedWrites)
      .toBeGreaterThanOrEqual(requiredTables.length);

    expect(injected).toBe(1);
    expect(rolledBack).toBe(1);

    return result;
  } finally {
    for (const restoreSpy of restore.reverse()) {
      restoreSpy();
    }
  }
}

function expectTransactionFailure(
  response: {
    status: number;
    body: unknown;
  }
) {
  const serialized = JSON.stringify(response.body);

  expect(response.status, serialized).toBe(500);

  expect(serialized).not.toContain(
    INJECTED_FAILURE
  );

  expect(response.body).not.toHaveProperty("data");
}

function usageTables(source: DataSource) {
  const user = source.entityMetadatas.find(
    metadata =>
      /aiuserdailyusage/i.test(
        metadata.name.replace(/_/g, "")
      )
  );

  const global = source.entityMetadatas.find(
    metadata =>
      /aiglobaldailyusage/i.test(
        metadata.name.replace(/_/g, "")
      )
  );

  if (!user || !global) {
    throw new Error("AI usage entity metadata missing");
  }

  const tables = [
    user.tableName,
    global.tableName
  ];

  for (const table of tables) {
    if (!/^[A-Za-z0-9_]+$/.test(table)) {
      throw new Error("Unsafe usage table name");
    }
  }

  return {
    user: user.tableName,
    global: global.tableName
  };
}

async function readUsageState(source: DataSource) {
  const tables = usageTables(source);

  const userRows = await source.query(
    "SELECT * FROM `" + tables.user + "`"
  );

  const globalRows = await source.query(
    "SELECT * FROM `" + tables.global + "`"
  );

  return {
    user: userRows.map(
      (row: unknown) => JSON.stringify(row)
    ).sort(),

    global: globalRows.map(
      (row: unknown) => JSON.stringify(row)
    ).sort()
  };
}

describe("Post AI transaction rollback integration", () => {
  const runtime = useRealTestApplication();

  const FIRST_SUMMARY =
    "\uCDE8\uBBF8 \uD65C\uB3D9\uC744 \uC644\uB8CC\uD588\uC2B5\uB2C8\uB2E4.";

  const SECOND_SUMMARY =
    "\uC0C8\uB85C\uC6B4 \uD65C\uB3D9\uC744 \uC644\uB8CC\uD588\uC2B5\uB2C8\uB2E4.";

  const ORIGINAL_TITLE = "Original activity title";
  const ORIGINAL_CONTENT = "Original hobby activity content.";

  type CacheRow = {
    id: number | string;
    title: string;
    content: string;
    ai_summary: string | null;
    source_hash: string | null;
    cache_hash: string | null;
    model: string | null;
    generated_ms: string | null;
    expires_ms: string | null;
  };

  async function assertSafeDatabase() {
    expect(process.env.NODE_ENV).toBe("test");

    const source = runtime.getDataSource();

    expect(source.isInitialized).toBe(true);

    const rows = await source.query(
      "SELECT DATABASE() AS database_name"
    );

    expect(rows[0].database_name).toBe("hobbystamp_test");
  }

  async function loginUser() {
    const fixture = createUserFixture();
    const client = runtime.createClient();

    const signup = await client.post("/api/auth/signup", {
      body: {
        email: fixture.email,
        password: fixture.password,
        nickname: fixture.nickname
      }
    });

    expect(signup.status).toBe(201);

    const login = await client.post("/api/auth/login", {
      body: {
        email: fixture.email,
        password: fixture.password
      }
    });

    expect(login.status).toBe(200);

    return extractAccessToken(login);
  }

  async function createHobby() {
    await assertSafeDatabase();

    const repository = runtime.getDataSource()
      .getRepository("Hobby");

    const hobby = await repository.save(
      repository.create({
        name: "Test hobby " + randomUUID().slice(0, 8),
        description: null
      })
    );

    return Number(hobby.id);
  }

  async function createPost(
    accessToken: string,
    hobbyId: number
  ) {
    const response = await runtime.createClient().post(
      "/api/posts",
      {
        accessToken,
        idempotencyKey: randomUUID(),
        body: {
          hobbyId,
          title: ORIGINAL_TITLE,
          content: ORIGINAL_CONTENT
        }
      }
    );

    expect(response.status).toBe(201);

    const id = Number(response.body.data.id);

    expect(Number.isSafeInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);

    return id;
  }

  async function readCache(postId: number): Promise<CacheRow> {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      `
      SELECT
        id,
        title,
        content,
        ai_summary,
        ai_summary_source_hash AS source_hash,
        ai_summary_cache_hash AS cache_hash,
        ai_summary_model AS model,
        CAST(
          TIMESTAMPDIFF(
            MICROSECOND,
            '1970-01-01 00:00:00',
            ai_summary_generated_at
          ) DIV 1000 AS CHAR
        ) AS generated_ms,
        CAST(
          TIMESTAMPDIFF(
            MICROSECOND,
            '1970-01-01 00:00:00',
            ai_summary_expires_at
          ) DIV 1000 AS CHAR
        ) AS expires_ms
      FROM posts
      WHERE id = ?
      `,
      [postId]
    );

    expect(rows).toHaveLength(1);

    return rows[0] as CacheRow;
  }

  async function requestSummary(
    accessToken: string,
    postId: number
  ) {
    return runtime.createClient().post(
      "/api/ai/posts/" + postId + "/summary",
      {
        accessToken,
        body: {}
      }
    );
  }

  async function updatePost(
    accessToken: string,
    postId: number,
    hobbyId: number,
    title: string,
    content: string
  ) {
    return runtime.createClient().put(
      "/api/posts/" + postId,
      {
        accessToken,
        idempotencyKey: randomUUID(),
        body: {
          hobbyId,
          title,
          content
        }
      }
    );
  }

  function success(content: string) {
    return {
      kind: "success" as const,
      content,
      finishReason: "stop"
    };
  }

  function expectSummary(
    response: Awaited<ReturnType<typeof requestSummary>>,
    summary: string
  ) {
    expect(response.status).toBe(200);
    

    expect(response.body.data).toEqual({
      summary
    });
  }

  async function expectValidCache(
    row: CacheRow,
    expectedSummary: string
  ) {
    expect(row.ai_summary).toBe(expectedSummary);
    expect(row.source_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.cache_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.model).toBeTruthy();

    expect(row.generated_ms).not.toBeNull();
    expect(row.expires_ms).not.toBeNull();

    const generated = Number(row.generated_ms);
    const expires = Number(row.expires_ms);

    const rows = await runtime.getDataSource().query(
      `
      SELECT CAST(
        TIMESTAMPDIFF(
          MICROSECOND,
          '1970-01-01 00:00:00',
          UTC_TIMESTAMP(3)
        ) DIV 1000 AS CHAR
      ) AS now_ms
      `
    );

    expect(expires - generated).toBe(604800000);

    expect(expires).toBeGreaterThan(
      Number(rows[0].now_ms)
    );
  }



  async function verifyPostRollback(
    existingCache: boolean
  ) {
    const owner = await loginUser();
    const hobbyId = await createHobby();

    const postId = await createPost(
      owner,
      hobbyId
    );

    const source = runtime.getDataSource();

    const mock = createAiProviderMock(
      existingCache
        ? [
            success(FIRST_SUMMARY),
            success(SECOND_SUMMARY),
            success(SECOND_SUMMARY)
          ]
        : [
            success(FIRST_SUMMARY),
            success(SECOND_SUMMARY)
          ]
    );

    await withMockAi(mock, async () => {
      const originalModel = process.env.GROQ_MODEL;

      try {
        if (existingCache) {
          expectSummary(
            await requestSummary(owner, postId),
            FIRST_SUMMARY
          );

          await expectValidCache(
            await readCache(postId),
            FIRST_SUMMARY
          );

          process.env.GROQ_MODEL = ALTERNATIVE_MODEL;
        }

        const before = await readCache(postId);

        const usageBefore = await readUsageState(source);

        const previousCalls = mock.callCount();

        const failed = await failBeforeCommit(
          source,
          ["posts"],
          () => requestSummary(owner, postId),
          "ai_summary_source_hash"
        );

        expectTransactionFailure(failed);

        expect(mock.callCount())
          .toBe(previousCalls + 1);

        expect(await readCache(postId))
          .toEqual(before);

        const usageAfterFailure =
          await readUsageState(source);

        expect(usageAfterFailure.user)
          .not.toEqual(usageBefore.user);

        expect(usageAfterFailure.global)
          .not.toEqual(usageBefore.global);

        expectSummary(
          await requestSummary(owner, postId),
          SECOND_SUMMARY
        );

        const saved = await readCache(postId);

        await expectValidCache(
          saved,
          SECOND_SUMMARY
        );

        expect(saved.title).toBe(before.title);
        expect(saved.content).toBe(before.content);

        if (existingCache) {
          expect(saved.model)
            .toBe(ALTERNATIVE_MODEL);

          expect(saved.source_hash)
            .toBe(before.source_hash);

          expect(saved.cache_hash)
            .not.toBe(before.cache_hash);
        }

        expectSummary(
          await requestSummary(owner, postId),
          SECOND_SUMMARY
        );

        expect(mock.callCount())
          .toBe(previousCalls + 2);

        expect(mock.pendingCount()).toBe(0);

        expect(await readCache(postId))
          .toEqual(saved);
      } finally {
        if (originalModel === undefined) {
          delete process.env.GROQ_MODEL;
        } else {
          process.env.GROQ_MODEL = originalModel;
        }
      }
    });
  }

  it("rolls back a newly written post cache when commit fails", async () => {
    await verifyPostRollback(false);
  });

  it("preserves an existing post cache when replacement commit fails", async () => {
    await verifyPostRollback(true);
  });

  it("rolls back both usage counters when quota reservation commit fails", async () => {
    const owner = await loginUser();
    const hobbyId = await createHobby();
    const postId = await createPost(owner, hobbyId);

    const source = runtime.getDataSource();

    const tables = usageTables(source);

    const mock = createAiProviderMock([
      success(SECOND_SUMMARY)
    ]);

    await withMockAi(mock, async () => {
      const before = await readUsageState(source);

      const postBefore = await readCache(postId);

      const failed = await failBeforeCommit(
        source,
        [
          tables.user.toLowerCase(),
          tables.global.toLowerCase()
        ],
        () => requestSummary(owner, postId)
      );

      expectTransactionFailure(failed);

      expect(await readUsageState(source))
        .toEqual(before);

      expect(await readCache(postId))
        .toEqual(postBefore);

      expect(mock.callCount()).toBe(0);
      expect(mock.pendingCount()).toBe(1);

      expectSummary(
        await requestSummary(owner, postId),
        SECOND_SUMMARY
      );

      const after = await readUsageState(source);

      expect(after.user).not.toEqual(before.user);
      expect(after.global).not.toEqual(before.global);

      await expectValidCache(
        await readCache(postId),
        SECOND_SUMMARY
      );

      expectSummary(
        await requestSummary(owner, postId),
        SECOND_SUMMARY
      );

      expect(await readUsageState(source))
        .toEqual(after);

      expect(mock.callCount()).toBe(1);
      expect(mock.pendingCount()).toBe(0);
    });
  });
});

describe("Hobby AI transaction rollback integration", () => {
  const runtime = useRealTestApplication();

  const FIRST = {
    type: "Explorer",
    description: "You enjoy exploring different hobby activities."
  };

  const SECOND = {
    type: "Healing",
    description: "Your recent activities support relaxation and recovery."
  };

  type User = {
    id: number;
    token: string;
  };

  type CacheRow = {
    type: string;
    description: string;
    source_hash: string;
    cache_hash: string;
    source_revision: string;
    model: string;
    sampled_record_count: number;
    generated_ms: string;
    expires_ms: string;
  };

  async function assertSafeDatabase() {
    expect(process.env.NODE_ENV).toBe("test");

    const source = runtime.getDataSource();

    expect(source.isInitialized).toBe(true);

    const rows = await source.query(
      "SELECT DATABASE() AS database_name"
    );

    expect(rows[0].database_name).toBe("hobbystamp_test");
  }

  async function loginUser(): Promise<User> {
    await assertSafeDatabase();

    const fixture = createUserFixture();
    const client = runtime.createClient();

    const signup = await client.post("/api/auth/signup", {
      body: {
        email: fixture.email,
        password: fixture.password,
        nickname: fixture.nickname
      }
    });

    expect(signup.status, JSON.stringify(signup.body))
      .toBe(201);

    const login = await client.post("/api/auth/login", {
      body: {
        email: fixture.email,
        password: fixture.password
      }
    });

    expect(login.status, JSON.stringify(login.body))
      .toBe(200);

    const rows = await runtime.getDataSource().query(
      "SELECT id FROM users WHERE email = ?",
      [fixture.email]
    );

    expect(rows).toHaveLength(1);

    return {
      id: Number(rows[0].id),
      token: extractAccessToken(login)
    };
  }

  async function createHobby() {
    await assertSafeDatabase();

    const repository = runtime.getDataSource()
      .getRepository("Hobby");

    const hobby = await repository.save(
      repository.create({
        name: "Test hobby " + randomUUID().slice(0, 8),
        description: null
      })
    );

    return Number(hobby.id);
  }

  function recordPayload(
    hobbyId: number,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      hobbyId,
      title: "Original hobby activity",
      content: "Completed the scheduled hobby activity.",
      activityDate: "2026-12-01",
      goalAchieved: true,
      ...overrides
    };
  }

  function recordUpdatePayload(
    hobbyId: number,
    overrides: Record<string, unknown> = {}
  ) {
    const {
      hobbyId: _hobbyId,
      ...body
    } = recordPayload(hobbyId, overrides);

    return body;
  }

  async function createRecord(
    user: User,
    hobbyId: number,
    overrides: Record<string, unknown> = {}
  ) {
    const response = await runtime.createClient().post(
      "/api/hobby-records",
      {
        accessToken: user.token,
        idempotencyKey: randomUUID(),
        body: recordPayload(hobbyId, overrides)
      }
    );

    expect(response.status, JSON.stringify(response.body))
      .toBe(201);

    const id = Number(response.body.data.id);

    expect(Number.isSafeInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);

    return id;
  }

  async function updateRecord(
    user: User,
    recordId: number,
    hobbyId: number,
    overrides: Record<string, unknown>
  ) {
    const response = await runtime.createClient().patch(
      "/api/hobby-records/" + recordId,
      {
        accessToken: user.token,
        idempotencyKey: randomUUID(),
        body: recordUpdatePayload(hobbyId, overrides)
      }
    );

    expect([200, 204], JSON.stringify(response.body))
      .toContain(response.status);
  }

  async function deleteRecord(
    user: User,
    recordId: number
  ) {
    const response = await runtime.createClient().delete(
      "/api/hobby-records/" + recordId,
      {
        accessToken: user.token,
        idempotencyKey: randomUUID()
      }
    );

    expect([200, 204], JSON.stringify(response.body))
      .toContain(response.status);
  }

  async function readRevision(userId: number) {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const metadata = source.getMetadata(
      "AiHobbyDataRevision"
    );

    const userColumn = metadata.columns.find(
      column =>
        column.propertyName === "userId" ||
        column.databaseName === "user_id"
    );

    const revisionColumn = metadata.columns.find(
      column =>
        column.propertyName === "revision" ||
        column.databaseName === "revision"
    );

    if (!userColumn || !revisionColumn) {
      throw new Error("Revision metadata missing");
    }

    const identifiers = [
      metadata.tableName,
      userColumn.databaseName,
      revisionColumn.databaseName
    ];

    for (const identifier of identifiers) {
      if (!/^[A-Za-z0-9_]+$/.test(identifier)) {
        throw new Error("Unsafe database identifier");
      }
    }

    const rows = await source.query(
      "SELECT CAST(`" +
        revisionColumn.databaseName +
        "` AS CHAR) AS revision FROM `" +
        metadata.tableName +
        "` WHERE `" +
        userColumn.databaseName +
        "` = ?",
      [userId]
    );

    expect(rows).toHaveLength(1);

    expect(rows[0].revision).toMatch(/^\d+$/);

    return BigInt(rows[0].revision);
  }

  async function readCache(
    userId: number
  ): Promise<CacheRow> {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      `
      SELECT
        analysis_type AS type,
        description,
        source_hash,
        cache_hash,
        CAST(source_revision AS CHAR) AS source_revision,
        model,
        sampled_record_count,
        CAST(
          TIMESTAMPDIFF(
            MICROSECOND,
            '1970-01-01 00:00:00',
            generated_at
          ) DIV 1000 AS CHAR
        ) AS generated_ms,
        CAST(
          TIMESTAMPDIFF(
            MICROSECOND,
            '1970-01-01 00:00:00',
            expires_at
          ) DIV 1000 AS CHAR
        ) AS expires_ms
      FROM ai_hobby_analysis_cache
      WHERE user_id = ?
      `,
      [userId]
    );

    expect(rows).toHaveLength(1);

    return rows[0] as CacheRow;
  }

  async function countRecords(userId: number) {
    const rows = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS total FROM hobby_records WHERE user_id = ?",
      [userId]
    );

    return Number(rows[0].total);
  }

  function success(result: typeof FIRST) {
    return {
      kind: "success" as const,
      content: JSON.stringify(result),
      finishReason: "stop"
    };
  }

  async function expectAnalysis(
    user: User,
    expected: typeof FIRST,
    count: number
  ) {
    const response = await runtime.createClient().post(
      "/api/ai/me/hobby-analysis",
      {
        accessToken: user.token,
        body: {}
      }
    );

    expect(response.status, JSON.stringify(response.body))
      .toBe(200);

    expect(response.body.data.type).toBe(expected.type);

    expect(response.body.data.description)
      .toBe(expected.description);

    expect(response.body.data.sampledRecordCount)
      .toBe(count);
  }

  async function expectCache(
    user: User,
    expected: typeof FIRST,
    count: number
  ) {
    const cache = await readCache(user.id);

    expect(cache.type).toBe(expected.type);
    expect(cache.description).toBe(expected.description);
    expect(cache.sampled_record_count).toBe(count);

    expect(cache.source_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(cache.cache_hash).toMatch(/^[a-f0-9]{64}$/);

    expect(cache.model).toBeTruthy();

    expect(BigInt(cache.source_revision))
      .toBe(await readRevision(user.id));

    expect(
      Number(cache.expires_ms) - Number(cache.generated_ms)
    ).toBe(86400000);

    const rows = await runtime.getDataSource().query(
      `
      SELECT CAST(
        TIMESTAMPDIFF(
          MICROSECOND,
          '1970-01-01 00:00:00',
          UTC_TIMESTAMP(3)
        ) DIV 1000 AS CHAR
      ) AS now_ms
      `
    );

    expect(Number(cache.expires_ms))
      .toBeGreaterThan(Number(rows[0].now_ms));

    return cache;
  }



  async function readCacheState(userId: number) {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      "SELECT * FROM ai_hobby_analysis_cache WHERE user_id = ?",
      [userId]
    );
  }

  async function requestAnalysis(user: User) {
    return runtime.createClient().post(
      "/api/ai/me/hobby-analysis",
      {
        accessToken: user.token,
        body: {}
      }
    );
  }

  async function verifyHobbyRollback(
    existingCache: boolean
  ) {
    const user = await loginUser();
    const hobbyId = await createHobby();

    await createRecord(user, hobbyId);

    const source = runtime.getDataSource();

    const mock = createAiProviderMock(
      existingCache
        ? [
            success(FIRST),
            success(SECOND),
            success(SECOND)
          ]
        : [
            success(FIRST),
            success(SECOND)
          ]
    );

    await withMockAi(mock, async () => {
      const originalModel = process.env.GROQ_MODEL;

      try {
        if (existingCache) {
          await expectAnalysis(user, FIRST, 1);

          await expectCache(user, FIRST, 1);

          process.env.GROQ_MODEL = ALTERNATIVE_MODEL;
        }

        const cacheBefore = await readCacheState(user.id);

        expect(cacheBefore).toHaveLength(
          existingCache ? 1 : 0
        );

        const revisionBefore = await readRevision(user.id);

        const usageBefore = await readUsageState(source);

        const previousCalls = mock.callCount();

        const failed = await failBeforeCommit(
          source,
          ["ai_hobby_analysis_cache"],
          () => requestAnalysis(user)
        );

        expectTransactionFailure(failed);

        expect(mock.callCount())
          .toBe(previousCalls + 1);

        expect(await readCacheState(user.id))
          .toEqual(cacheBefore);

        expect(await readRevision(user.id))
          .toBe(revisionBefore);

        expect(await countRecords(user.id)).toBe(1);

        const usageAfterFailure =
          await readUsageState(source);

        expect(usageAfterFailure.user)
          .not.toEqual(usageBefore.user);

        expect(usageAfterFailure.global)
          .not.toEqual(usageBefore.global);

        await expectAnalysis(
          user,
          SECOND,
          1
        );

        const regenerated = await expectCache(
          user,
          SECOND,
          1
        );

        expect(BigInt(regenerated.source_revision))
          .toBe(revisionBefore);

        if (existingCache) {
          expect(regenerated.model)
            .toBe(ALTERNATIVE_MODEL);

          expect(regenerated.source_hash)
            .toBe(cacheBefore[0].source_hash);

          expect(regenerated.cache_hash)
            .not.toBe(cacheBefore[0].cache_hash);
        }

        await expectAnalysis(
          user,
          SECOND,
          1
        );

        expect(mock.callCount())
          .toBe(previousCalls + 2);

        expect(mock.pendingCount()).toBe(0);

        expect(await readCache(user.id))
          .toEqual(regenerated);

        expect(await readRevision(user.id))
          .toBe(revisionBefore);
      } finally {
        if (originalModel === undefined) {
          delete process.env.GROQ_MODEL;
        } else {
          process.env.GROQ_MODEL = originalModel;
        }
      }
    });
  }

  it("rolls back a new analysis cache when commit fails", async () => {
    await verifyHobbyRollback(false);
  });

  it("preserves an existing analysis cache when replacement commit fails", async () => {
    await verifyHobbyRollback(true);
  });
});
