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


describe("Idempotency concurrent request integration", () => {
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



  const IN_PROGRESS_CODE =
    "IDEMPOTENCY_IN_PROGRESS";

  const PAYLOAD_MISMATCH_CODE =
    "IDEMPOTENCY_PAYLOAD_MISMATCH";

  function expectConflictCode(
    response: HttpResult,
    allowedCodes: string[]
  ) {
    const serialized = JSON.stringify(response.body);

    expect(response.status, serialized)
      .toBe(409);

    expect(
      allowedCodes.some(
        code => serialized.includes(
          JSON.stringify(code)
        )
      ),
      serialized
    ).toBe(true);

    expect(response.body)
      .not.toHaveProperty("data");
  }

  function expectParallelResponses<T extends HttpResult>(
    responses: T[]
  ): T {
    const completed = responses.filter(
      response => response.status === 201
    );

    expect(completed.length)
      .toBeGreaterThanOrEqual(1);

    const original = completed[0];

    if (!original) {
      throw new Error("No successful concurrent response");
    }

    for (const response of responses) {
      if (response.status === 201) {
        expectReplay(response, original);
      } else {
        expectConflictCode(
          response,
          [IN_PROGRESS_CODE]
        );
      }
    }

    return original;
  }

  async function waitForGate(
    promise: Promise<unknown>,
    label: string
  ) {
    let timeout: ReturnType<typeof setTimeout> | undefined;

    try {
      await Promise.race([
        promise,

        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error(label)),
            5000
          );
        })
      ]);
    } finally {
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
    }
  }

  async function runWithPostInsertOverlap<
    T extends HttpResult
  >(
    firstRequest: () => Promise<T>,
    remainingRequests: Array<() => Promise<T>>
  ): Promise<T[]> {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const ledgerTable =
      resolveLedgerMetadata(source).table.toLowerCase();

    let enter!: () => void;
    let overlap!: () => void;
    let release!: () => void;

    const entered = new Promise<void>(resolve => {
      enter = resolve;
    });

    const overlapping = new Promise<void>(resolve => {
      overlap = resolve;
    });

    const released = new Promise<void>(resolve => {
      release = resolve;
    });

    const restore: Array<() => void> = [];

    let primaryRunner: object | undefined;

    let interceptedInserts = 0;
    let observedCompetingQueries = 0;

    const createOriginal =
      source.createQueryRunner.bind(source);

    const createSpy = vi.spyOn(
      source,
      "createQueryRunner"
    );

    restore.push(() => createSpy.mockRestore());

    createSpy.mockImplementation((...args) => {
      const runner = createOriginal(...args);

      const originalQuery =
        runner.query.bind(runner);

      const querySpy = vi.spyOn(
        runner,
        "query"
      );

      restore.push(() => querySpy.mockRestore());

      querySpy.mockImplementation(async (...queryArgs) => {
        const sql = String(queryArgs[0])
          .replace(/`/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .toLowerCase();

        if (
          !primaryRunner &&
          /^insert(?: ignore)? into posts\b/.test(sql)
        ) {
          primaryRunner = runner;
          interceptedInserts += 1;

          expect(runner.isTransactionActive)
            .toBe(true);

          enter();

          await released;
        } else if (
          primaryRunner &&
          runner !== primaryRunner &&
          sql.includes(ledgerTable)
        ) {
          observedCompetingQueries += 1;

          overlap();
        }

        return originalQuery(...queryArgs);
      });

      return runner;
    });

    const pending: Promise<T>[] = [];

    try {
      const primary = firstRequest();

      pending.push(primary);

      await waitForGate(
        Promise.race([
          entered,

          primary.then(() => {
            throw new Error(
              "Primary request finished before INSERT gate"
            );
          })
        ]),
        "Post INSERT gate was not reached"
      );

      for (const request of remainingRequests) {
        const task = request();

        pending.push(task);

        void task.catch(() => undefined);
      }

      await waitForGate(
        overlapping,
        "No competing idempotency query reached the database"
      );

      expect(interceptedInserts).toBe(1);

      expect(observedCompetingQueries)
        .toBeGreaterThanOrEqual(1);

      release();

      return await Promise.all(pending);
    } finally {
      release();

      await Promise.allSettled(pending);

      for (const restoreSpy of restore.reverse()) {
        restoreSpy();
      }
    }
  }

  it("creates exactly one post for eight overlapping requests with the same key", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const body = postPayload(hobbyId);

    const responses = await runWithPostInsertOverlap(
      () => submitPost(user, key, body),

      Array.from(
        { length: 7 },
        () => () => submitPost(user, key, body)
      )
    );

    expect(responses).toHaveLength(8);

    const original =
      expectParallelResponses(responses);

    const saved = await readPosts();

    expect(saved).toHaveLength(1);

    expect(Number(saved[0]?.id))
      .toBe(Number(original.body.data.id));

    expect(Number(saved[0]?.user_id))
      .toBe(user.id);

    await expectCompletedLedger(
      runtime.getDataSource(),
      1,
      [201]
    );

    expectReplay(
      await submitPost(user, key, body),
      original
    );

    expect(await readPosts()).toEqual(saved);

    await expectCompletedLedger(
      runtime.getDataSource(),
      1,
      [201]
    );
  });

  it("creates a single hobby record and applies its side effects once under parallel requests", async () => {
    const user = await loginUser();

    const control = await loginUser();

    const hobbyId = await createHobby();

    const seed = {
      title: "Seed hobby activity",
      content: "Initial record before parallel execution."
    };

    await createRecord(
      user,
      hobbyId,
      seed
    );

    await createRecord(
      control,
      hobbyId,
      seed
    );

    const originalRevision =
      await readRevision(user.id);

    const key = randomUUID();

    const overrides = {
      title: "Parallel hobby activity",
      content: "Only one additional record is expected.",
      goalAchieved: true
    };

    const body = recordPayload(
      hobbyId,
      overrides
    );

    const stampsBeforeControl =
      await countStamps();

    await createRecord(
      control,
      hobbyId,
      overrides
    );

    const stampsAfterControl =
      await countStamps();

    const expectedStampIncrement =
      stampsAfterControl - stampsBeforeControl;

    const responses = await Promise.all(
      Array.from(
        { length: 8 },
        () => submitRecord(user, key, body)
      )
    );

    expect(responses).toHaveLength(8);

    const original =
      expectParallelResponses(responses);

    expect(await countRecords(user.id))
      .toBe(2);

    expect(await readRevision(user.id))
      .toBe(originalRevision + 1n);

    expect(await countStamps())
      .toBe(
        stampsAfterControl +
        expectedStampIncrement
      );

    const saved = await readRecords();

    expect(saved).toHaveLength(4);

    const concurrentRecord = saved.find(
      row =>
        Number(row.id) ===
        Number(original.body.data.id)
    );

    expect(concurrentRecord).toBeDefined();

    expect(Number(concurrentRecord?.user_id))
      .toBe(user.id);

    const stampsAfter = await countStamps();

    expectReplay(
      await submitRecord(user, key, body),
      original
    );

    expect(await readRecords()).toEqual(saved);

    expect(await countStamps()).toBe(stampsAfter);

    expect(await readRevision(user.id))
      .toBe(originalRevision + 1n);

    await expectCompletedLedger(
      runtime.getDataSource(),
      4,
      [201, 201, 201, 201]
    );
  });

  it("rejects conflicting payloads submitted while the original request is executing", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const originalBody = postPayload(hobbyId);

    const conflictingBody = {
      ...originalBody,
      title: "Conflicting concurrent title",
      content: "This content must not be stored."
    };

    const responses = await runWithPostInsertOverlap(
      () => submitPost(
        user,
        key,
        originalBody
      ),

      Array.from(
        { length: 4 },
        () => () => submitPost(
          user,
          key,
          conflictingBody
        )
      )
    );

    expect(responses).toHaveLength(5);

    const original = responses[0];

    if (!original) {
      throw new Error("Primary response missing");
    }

    expect(original.status, JSON.stringify(original.body))
      .toBe(201);

    for (const response of responses.slice(1)) {
      expectConflictCode(
        response,
        [
          PAYLOAD_MISMATCH_CODE,
          IN_PROGRESS_CODE
        ]
      );
    }

    const saved = await readPosts();

    expect(saved).toHaveLength(1);

    expect(saved[0]?.title)
      .toBe(originalBody.title);

    const conflictAfterCompletion = await submitPost(
      user,
      key,
      conflictingBody
    );

    expectConflictCode(
      conflictAfterCompletion,
      [PAYLOAD_MISMATCH_CODE]
    );

    expectReplay(
      await submitPost(
        user,
        key,
        originalBody
      ),
      original
    );

    expect(await readPosts()).toEqual(saved);

    await expectCompletedLedger(
      runtime.getDataSource(),
      1,
      [201]
    );
  });

  it("allows independent users to execute the same key concurrently", async () => {
    const firstUser = await loginUser();

    const secondUser = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const firstBody = postPayload(
      hobbyId,
      "First user's independent concurrent post"
    );

    const secondBody = postPayload(
      hobbyId,
      "Second user's independent concurrent post"
    );

    const [
      firstResponses,
      secondResponses
    ] = await Promise.all([
      Promise.all(
        Array.from(
          { length: 4 },
          () => submitPost(
            firstUser,
            key,
            firstBody
          )
        )
      ),

      Promise.all(
        Array.from(
          { length: 4 },
          () => submitPost(
            secondUser,
            key,
            secondBody
          )
        )
      )
    ]);

    const first =
      expectParallelResponses(firstResponses);

    const second =
      expectParallelResponses(secondResponses);

    expect(Number(first.body.data.id))
      .not.toBe(Number(second.body.data.id));

    const saved = await readPosts();

    expect(saved).toHaveLength(2);

    expect(
      saved.filter(
        row => Number(row.user_id) === firstUser.id
      )
    ).toHaveLength(1);

    expect(
      saved.filter(
        row => Number(row.user_id) === secondUser.id
      )
    ).toHaveLength(1);

    expectReplay(
      await submitPost(
        firstUser,
        key,
        firstBody
      ),
      first
    );

    expectReplay(
      await submitPost(
        secondUser,
        key,
        secondBody
      ),
      second
    );

    expect(await readPosts()).toEqual(saved);

    await expectScopeMatrix(
      [firstUser.id, secondUser.id],
      1,
      [201, 201]
    );
  });

  it("does not incorrectly deduplicate parallel requests with distinct keys", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const body = postPayload(hobbyId);

    const keys = Array.from(
      { length: 4 },
      () => randomUUID()
    );

    expect(new Set(keys).size).toBe(4);

    const responses = await Promise.all(
      keys.map(
        key => submitPost(user, key, body)
      )
    );

    for (const response of responses) {
      expect(
        response.status,
        JSON.stringify(response.body)
      ).toBe(201);
    }

    expect(
      new Set(
        responses.map(
          response => Number(response.body.data.id)
        )
      ).size
    ).toBe(4);

    const saved = await readPosts();

    expect(saved).toHaveLength(4);

    for (const [index, key] of keys.entries()) {
      const original = responses[index];

      if (!original) {
        throw new Error(
          "Original response missing at index " + index
        );
      }

      expectReplay(
        await submitPost(user, key, body),
        original
      );
    }

    expect(await readPosts()).toEqual(saved);

    await expectCompletedLedger(
      runtime.getDataSource(),
      4,
      [201, 201, 201, 201]
    );
  });
});
