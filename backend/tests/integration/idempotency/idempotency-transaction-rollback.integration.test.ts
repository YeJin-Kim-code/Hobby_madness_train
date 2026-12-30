import { vi } from "vitest";
import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";

import { useRealTestApplication } from "../../helpers/real-app.helper";
import { withMockAi } from "../../helpers/real-ai.helper";
import { createAiProviderMock } from "../../helpers/ai-fault.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";


import type { DataSource } from "typeorm";

type HttpResult = {
  status: number;
  body: unknown;
};

function resolveLedgerMetadata(source: DataSource) {
  const metadata = source.getMetadata(
    "IdempotencyRecord"
  );

  function normalizeName(name: string) {
    return name.replace(/_/g, "").toLowerCase();
  }

  const status = metadata.columns.find(
    column =>
      normalizeName(column.propertyName) === "status" ||
      normalizeName(column.databaseName) === "status"
  );

  const responseStatus = metadata.columns.find(
    column => {
      const names = [
        normalizeName(column.propertyName),
        normalizeName(column.databaseName)
      ];

      return names.some(name => [
        "responsestatus",
        "responsestatuscode",
        "httpstatus",
        "responsehttpstatus"
      ].includes(name));
    }
  );

  if (!status || !responseStatus) {
    throw new Error(
      "Idempotency status or response status metadata missing: " +
      metadata.columns.map(
        column => column.propertyName
      ).join(", ")
    );
  }

  const identifiers = [
    metadata.tableName,
    status.databaseName,
    responseStatus.databaseName
  ];

  for (const identifier of identifiers) {
    if (!/^[A-Za-z0-9_]+$/.test(identifier)) {
      throw new Error("Unsafe idempotency identifier");
    }
  }

  return {
    table: metadata.tableName,
    status: status.databaseName,
    responseStatus: responseStatus.databaseName
  };
}

async function readLedger(source: DataSource) {
  expect(process.env.NODE_ENV).toBe("test");

  const database = await source.query(
    "SELECT DATABASE() AS database_name"
  );

  expect(database[0].database_name)
    .toBe("hobbystamp_test");

  const metadata = resolveLedgerMetadata(source);

  return await source.query(
    "SELECT `" + metadata.status +
    "` AS status, `" + metadata.responseStatus +
    "` AS response_status FROM `" +
    metadata.table + "`"
  ) as Array<{
    status: string;
    response_status: number | string | null;
  }>;
}

async function expectCompletedLedger(
  source: DataSource,
  count: number,
  statuses: number[]
) {
  const rows = await readLedger(source);

  expect(rows).toHaveLength(count);

  for (const row of rows) {
    expect(String(row.status).toUpperCase())
      .toBe("COMPLETED");
  }

  expect(
    rows.map(
      row => Number(row.response_status)
    ).sort((a, b) => a - b)
  ).toEqual(
    [...statuses].sort((a, b) => a - b)
  );
}

function expectReplay(
  replayed: HttpResult,
  original: HttpResult
) {
  expect(
    replayed.status,
    JSON.stringify(replayed.body)
  ).toBe(original.status);

  expect(replayed.body).toEqual(original.body);
}



const INJECTED_FAILURE =
  "ST785_PRIVATE_TRANSACTION_FAILURE_MARKER";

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
    /^(?:insert(?: ignore)? into|update|replace into|delete from)\s+([a-z0-9_]+)\b/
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


describe("Idempotency transaction rollback integration", () => {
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



  async function countStamps() {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS total FROM stamps"
    );

    return Number(rows[0].total);
  }

  async function submitRecord(
    user: User,
    key: string,
    body: Record<string, unknown>
  ) {
    return runtime.createClient().post(
      "/api/hobby-records",
      {
        accessToken: user.token,
        idempotencyKey: key,
        body
      }
    );
  }



  function postPayload(
    hobbyId: number,
    title = "Scope isolation post"
  ) {
    return {
      hobbyId,
      title,
      content: "Independent idempotency scope content."
    };
  }

  async function submitPost(
    user: User,
    key: string,
    body: Record<string, unknown>
  ) {
    return runtime.createClient().post(
      "/api/posts",
      {
        accessToken: user.token,
        idempotencyKey: key,
        body
      }
    );
  }

  async function submitPostUpdate(
    user: User,
    postId: number,
    key: string,
    body: Record<string, unknown>
  ) {
    return runtime.createClient().put(
      "/api/posts/" + postId,
      {
        accessToken: user.token,
        idempotencyKey: key,
        body
      }
    );
  }

  async function readPosts() {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      "SELECT id, user_id, hobby_id, title, content FROM posts ORDER BY id"
    ) as Promise<Array<{
      id: number | string;
      user_id: number | string;
      hobby_id: number | string;
      title: string;
      content: string;
    }>>;
  }

  async function readRecords() {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      "SELECT id, user_id, hobby_id, title, content FROM hobby_records ORDER BY id"
    ) as Promise<Array<{
      id: number | string;
      user_id: number | string;
      hobby_id: number | string;
      title: string;
      content: string;
    }>>;
  }

  async function readScopeRows() {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const ledger = resolveLedgerMetadata(source);

    const metadata = source.entityMetadatas.find(
      item => item.tableName === ledger.table
    );

    if (!metadata) {
      throw new Error("Idempotency entity metadata missing");
    }

    function normalizeName(name: string) {
      return name.replace(/_/g, "")
        .toLowerCase();
    }

    const userColumn = metadata.columns.find(
      column =>
        normalizeName(column.propertyName) === "userid" ||
        normalizeName(column.databaseName) === "userid"
    );

    const scopeColumn = metadata.columns.find(
      column => [
        normalizeName(column.propertyName),
        normalizeName(column.databaseName)
      ].some(
        name => name === "apiscope" || name === "scope"
      )
    );

    if (!userColumn || !scopeColumn) {
      throw new Error(
        "User or API scope metadata missing: " +
        metadata.columns.map(
          column => column.propertyName
        ).join(", ")
      );
    }

    for (const identifier of [
      ledger.table,
      userColumn.databaseName,
      scopeColumn.databaseName
    ]) {
      if (!/^[A-Za-z0-9_]+$/.test(identifier)) {
        throw new Error("Unsafe scope database identifier");
      }
    }

    return await source.query(
      "SELECT `" + userColumn.databaseName +
      "` AS user_id, `" + scopeColumn.databaseName +
      "` AS api_scope FROM `" +
      ledger.table + "`"
    ) as Array<{
      user_id: number | string;
      api_scope: string;
    }>;
  }

  async function expectScopeMatrix(
    userIds: number[],
    scopesPerUser: number,
    statuses: number[]
  ) {
    await expectCompletedLedger(
      runtime.getDataSource(),
      userIds.length * scopesPerUser,
      statuses
    );

    const rows = await readScopeRows();

    expect(rows).toHaveLength(
      userIds.length * scopesPerUser
    );

    const actualUsers = [
      ...new Set(
        rows.map(row => Number(row.user_id))
      )
    ].sort((a, b) => a - b);

    expect(actualUsers).toEqual(
      [...userIds].sort((a, b) => a - b)
    );

    const globalScopes = new Set(
      rows.map(row => row.api_scope)
    );

    expect(globalScopes.size).toBe(scopesPerUser);

    for (const scope of globalScopes) {
      expect(typeof scope).toBe("string");
      expect(scope.length).toBeGreaterThan(0);
    }

    for (const userId of userIds) {
      const userRows = rows.filter(
        row => Number(row.user_id) === userId
      );

      expect(userRows)
        .toHaveLength(scopesPerUser);

      expect(
        new Set(
          userRows.map(row => row.api_scope)
        ).size
      ).toBe(scopesPerUser);
    }
  }

  async function verifyUserIsolation(
    differentPayload: boolean
  ) {
    const firstUser = await loginUser();

    const secondUser = await loginUser();

    expect(firstUser.id)
      .not.toBe(secondUser.id);

    const hobbyId = await createHobby();

    const key = randomUUID();

    const firstBody = postPayload(hobbyId);

    const secondBody = differentPayload
      ? postPayload(
          hobbyId,
          "Second user's independent post"
        )
      : postPayload(hobbyId);

    const first = await submitPost(
      firstUser,
      key,
      firstBody
    );

    expect(first.status, JSON.stringify(first.body))
      .toBe(201);

    const second = await submitPost(
      secondUser,
      key,
      secondBody
    );

    expect(second.status, JSON.stringify(second.body))
      .toBe(201);

    const firstId = Number(first.body.data.id);

    const secondId = Number(second.body.data.id);

    expect(firstId).not.toBe(secondId);

    const originalPosts = await readPosts();

    expect(originalPosts).toHaveLength(2);

    expect(
      originalPosts.find(
        row => Number(row.id) === firstId
      )
    ).toMatchObject({
      title: firstBody.title
    });

    expect(
      originalPosts.find(
        row => Number(row.id) === secondId
      )
    ).toMatchObject({
      title: secondBody.title
    });

    expect(
      Number(
        originalPosts.find(
          row => Number(row.id) === firstId
        )?.user_id
      )
    ).toBe(firstUser.id);

    expect(
      Number(
        originalPosts.find(
          row => Number(row.id) === secondId
        )?.user_id
      )
    ).toBe(secondUser.id);

    await expectScopeMatrix(
      [firstUser.id, secondUser.id],
      1,
      [201, 201]
    );

    expectReplay(
      await submitPost(firstUser, key, firstBody),
      first
    );

    expectReplay(
      await submitPost(secondUser, key, secondBody),
      second
    );

    expect(await readPosts())
      .toEqual(originalPosts);

    await expectScopeMatrix(
      [firstUser.id, secondUser.id],
      1,
      [201, 201]
    );
  }



  async function readTableState(
    table: string
  ): Promise<string[]> {
    await assertSafeDatabase();

    if (!/^[A-Za-z0-9_]+$/.test(table)) {
      throw new Error("Unsafe database table name");
    }

    const rows = await runtime.getDataSource().query(
      "SELECT * FROM `" + table + "`"
    );

    return rows.map(
      (row: unknown) => JSON.stringify(row)
    ).sort();
  }

  async function readCompletedState(
    source: DataSource
  ) {
    const rows = await readLedger(source);

    return rows.filter(
      row =>
        String(row.status).toUpperCase() ===
        "COMPLETED"
    ).map(
      row => Number(row.response_status)
    ).sort((a, b) => a - b);
  }

  function transactionTables(
    businessTable: string
  ) {
    const metadata = resolveLedgerMetadata(
      runtime.getDataSource()
    );

    return [
      businessTable.toLowerCase(),
      metadata.table.toLowerCase()
    ];
  }

  async function submitDelete(
    user: User,
    postId: number,
    key: string
  ) {
    return runtime.createClient().delete(
      "/api/posts/" + postId,
      {
        accessToken: user.token,
        idempotencyKey: key
      }
    );
  }

  it("does not persist a completed response for an invalid request and permits a corrected retry", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    const key = randomUUID();

    const validBody = postPayload(hobbyId);

    const failed = await submitPost(
      user,
      key,
      {
        ...validBody,
        title: ""
      }
    );

    expect(
      failed.status,
      JSON.stringify(failed.body)
    ).toBe(400);

    expect(await readPosts()).toEqual([]);

    expect(await readCompletedState(source))
      .toEqual([]);

    expect(await readLedger(source))
      .toEqual([]);

    const retry = await submitPost(
      user,
      key,
      validBody
    );

    expect(
      retry.status,
      JSON.stringify(retry.body)
    ).toBe(201);

    expect(await readPosts()).toHaveLength(1);

    await expectCompletedLedger(
      source,
      1,
      [201]
    );

    expectReplay(
      await submitPost(user, key, validBody),
      retry
    );

    expect(await readPosts()).toHaveLength(1);
  });

  it("rolls back both post creation and idempotency completion when commit fails", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    const key = randomUUID();

    const body = postPayload(hobbyId);

    const before =
      await readTableState("posts");

    const completedBefore =
      await readCompletedState(source);

    const failed = await failBeforeCommit(
      source,
      transactionTables("posts"),
      () => submitPost(user, key, body)
    );

    expectTransactionFailure(failed);

    expect(await readTableState("posts"))
      .toEqual(before);

    expect(await readCompletedState(source))
      .toEqual(completedBefore);

    const retry = await submitPost(
      user,
      key,
      body
    );

    expect(
      retry.status,
      JSON.stringify(retry.body)
    ).toBe(201);

    const saved = await readPosts();

    expect(saved).toHaveLength(1);

    expect(Number(saved[0]?.id))
      .toBe(Number(retry.body.data.id));

    expect(Number(saved[0]?.user_id))
      .toBe(user.id);

    await expectCompletedLedger(
      source,
      1,
      [201]
    );

    expectReplay(
      await submitPost(user, key, body),
      retry
    );

    expect(await readPosts()).toEqual(saved);
  });

  it("rolls back hobby record creation, stamp side effects and revision changes", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    await createRecord(
      user,
      hobbyId,
      {
        title: "Initial hobby record"
      }
    );

    const revisionBefore =
      await readRevision(user.id);

    const recordsBefore =
      await readTableState("hobby_records");

    const stampsBefore =
      await readTableState("stamps");

    const completedBefore =
      await readCompletedState(source);

    const key = randomUUID();

    const body = recordPayload(
      hobbyId,
      {
        title: "Transaction rollback activity",
        content: "This record must not survive rollback.",
        goalAchieved: true
      }
    );

    const failed = await failBeforeCommit(
      source,
      transactionTables("hobby_records"),
      () => submitRecord(user, key, body)
    );

    expectTransactionFailure(failed);

    expect(await readTableState("hobby_records"))
      .toEqual(recordsBefore);

    expect(await readTableState("stamps"))
      .toEqual(stampsBefore);

    expect(await readRevision(user.id))
      .toBe(revisionBefore);

    expect(await readCompletedState(source))
      .toEqual(completedBefore);

    const retry = await submitRecord(
      user,
      key,
      body
    );

    expect(
      retry.status,
      JSON.stringify(retry.body)
    ).toBe(201);

    expect(await countRecords(user.id))
      .toBe(2);

    expect(await readRevision(user.id))
      .toBe(revisionBefore + 1n);

    const savedRecords =
      await readTableState("hobby_records");

    const savedStamps =
      await readTableState("stamps");

    await expectCompletedLedger(
      source,
      2,
      [201, 201]
    );

    expectReplay(
      await submitRecord(user, key, body),
      retry
    );

    expect(await readTableState("hobby_records"))
      .toEqual(savedRecords);

    expect(await readTableState("stamps"))
      .toEqual(savedStamps);

    expect(await readRevision(user.id))
      .toBe(revisionBefore + 1n);
  });

  it("preserves original post data when an update transaction fails", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    const created = await submitPost(
      user,
      randomUUID(),
      postPayload(hobbyId)
    );

    expect(
      created.status,
      JSON.stringify(created.body)
    ).toBe(201);

    const postId = Number(created.body.data.id);

    const before =
      await readTableState("posts");

    const completedBefore =
      await readCompletedState(source);

    const key = randomUUID();

    const body = {
      hobbyId,
      title: "Updated after successful retry",
      content: "Failed transaction content must not persist."
    };

    const failed = await failBeforeCommit(
      source,
      transactionTables("posts"),
      () => submitPostUpdate(
        user,
        postId,
        key,
        body
      )
    );

    expectTransactionFailure(failed);

    expect(await readTableState("posts"))
      .toEqual(before);

    expect(await readCompletedState(source))
      .toEqual(completedBefore);

    const retry = await submitPostUpdate(
      user,
      postId,
      key,
      body
    );

    expect(
      [200, 204],
      JSON.stringify(retry.body)
    ).toContain(retry.status);

    const saved = await readPosts();

    expect(saved).toHaveLength(1);

    expect(Number(saved[0]?.id)).toBe(postId);

    expect(saved[0]?.title).toBe(body.title);

    expect(saved[0]?.content).toBe(body.content);

    await expectCompletedLedger(
      source,
      2,
      [201, retry.status]
    );

    const savedState =
      await readTableState("posts");

    expectReplay(
      await submitPostUpdate(
        user,
        postId,
        key,
        body
      ),
      retry
    );

    expect(await readTableState("posts"))
      .toEqual(savedState);
  });

  it("restores a deleted post when the deletion transaction fails and safely retries", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    const created = await submitPost(
      user,
      randomUUID(),
      postPayload(hobbyId)
    );

    expect(
      created.status,
      JSON.stringify(created.body)
    ).toBe(201);

    const postId = Number(created.body.data.id);

    const before =
      await readTableState("posts");

    const completedBefore =
      await readCompletedState(source);

    const key = randomUUID();

    const failed = await failBeforeCommit(
      source,
      transactionTables("posts"),
      () => submitDelete(
        user,
        postId,
        key
      )
    );

    expectTransactionFailure(failed);

    expect(await readTableState("posts"))
      .toEqual(before);

    expect(await readCompletedState(source))
      .toEqual(completedBefore);

    const retry = await submitDelete(
      user,
      postId,
      key
    );

    expect(
      [200, 204],
      JSON.stringify(retry.body)
    ).toContain(retry.status);

    expect(await readPosts()).toEqual([]);

    await expectCompletedLedger(
      source,
      2,
      [201, retry.status]
    );

    expectReplay(
      await submitDelete(
        user,
        postId,
        key
      ),
      retry
    );

    expect(await readPosts()).toEqual([]);

    await expectCompletedLedger(
      source,
      2,
      [201, retry.status]
    );
  });
});
