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


describe("Idempotency user and API scope isolation integration", () => {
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

  it("isolates the same key and same payload across different users", async () => {
    await verifyUserIsolation(false);
  });

  it("isolates the same key with different payloads across different users", async () => {
    await verifyUserIsolation(true);
  });

  it("isolates the same key across post creation and hobby record creation APIs", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const postBody = postPayload(hobbyId);

    const hobbyBody = recordPayload(
      hobbyId,
      {
        title: "Independent hobby record"
      }
    );

    const post = await submitPost(
      user,
      key,
      postBody
    );

    expect(post.status, JSON.stringify(post.body))
      .toBe(201);

    const record = await submitRecord(
      user,
      key,
      hobbyBody
    );

    expect(record.status, JSON.stringify(record.body))
      .toBe(201);

    const postsBefore = await readPosts();

    const recordsBefore = await readRecords();

    expect(postsBefore).toHaveLength(1);
    expect(recordsBefore).toHaveLength(1);

    const revision = await readRevision(user.id);

    const stamps = await countStamps();

    await expectScopeMatrix(
      [user.id],
      2,
      [201, 201]
    );

    expectReplay(
      await submitPost(user, key, postBody),
      post
    );

    expectReplay(
      await submitRecord(user, key, hobbyBody),
      record
    );

    expect(await readPosts()).toEqual(postsBefore);

    expect(await readRecords()).toEqual(recordsBefore);

    expect(await readRevision(user.id))
      .toBe(revision);

    expect(await countStamps()).toBe(stamps);

    await expectScopeMatrix(
      [user.id],
      2,
      [201, 201]
    );
  });

  it("isolates the same key between post creation and post update APIs", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const originalBody = postPayload(hobbyId);

    const created = await submitPost(
      user,
      key,
      originalBody
    );

    expect(created.status, JSON.stringify(created.body))
      .toBe(201);

    const postId = Number(created.body.data.id);

    const updateBody = {
      ...originalBody,
      title: "Updated within an independent API scope",
      content: "The same key is valid in the PUT scope."
    };

    const updated = await submitPostUpdate(
      user,
      postId,
      key,
      updateBody
    );

    expect(
      [200, 204],
      JSON.stringify(updated.body)
    ).toContain(updated.status);

    const current = await readPosts();

    expect(current).toHaveLength(1);

    expect(current[0]?.title)
      .toBe(updateBody.title);

    expect(current[0]?.content)
      .toBe(updateBody.content);

    await expectScopeMatrix(
      [user.id],
      2,
      [201, updated.status]
    );

    expectReplay(
      await submitPost(user, key, originalBody),
      created
    );

    expectReplay(
      await submitPostUpdate(
        user,
        postId,
        key,
        updateBody
      ),
      updated
    );

    expect(await readPosts()).toEqual(current);

    await expectScopeMatrix(
      [user.id],
      2,
      [201, updated.status]
    );
  });

  it("maintains four independent request scopes for two users and two APIs", async () => {
    const first = await loginUser();

    const second = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const postBody = postPayload(hobbyId);

    const recordBody = recordPayload(hobbyId);

    const firstPost = await submitPost(
      first,
      key,
      postBody
    );

    const secondPost = await submitPost(
      second,
      key,
      postBody
    );

    const firstRecord = await submitRecord(
      first,
      key,
      recordBody
    );

    const secondRecord = await submitRecord(
      second,
      key,
      recordBody
    );

    for (const response of [
      firstPost,
      secondPost,
      firstRecord,
      secondRecord
    ]) {
      expect(
        response.status,
        JSON.stringify(response.body)
      ).toBe(201);
    }

    expect(Number(firstPost.body.data.id))
      .not.toBe(Number(secondPost.body.data.id));

    expect(Number(firstRecord.body.data.id))
      .not.toBe(Number(secondRecord.body.data.id));

    const postsBefore = await readPosts();

    const recordsBefore = await readRecords();

    expect(postsBefore).toHaveLength(2);

    expect(recordsBefore).toHaveLength(2);

    for (const user of [first, second]) {
      expect(
        postsBefore.filter(
          row => Number(row.user_id) === user.id
        )
      ).toHaveLength(1);

      expect(
        recordsBefore.filter(
          row => Number(row.user_id) === user.id
        )
      ).toHaveLength(1);
    }

    const firstRevision =
      await readRevision(first.id);

    const secondRevision =
      await readRevision(second.id);

    const stampsBefore = await countStamps();

    await expectScopeMatrix(
      [first.id, second.id],
      2,
      [201, 201, 201, 201]
    );

    expectReplay(
      await submitRecord(second, key, recordBody),
      secondRecord
    );

    expectReplay(
      await submitPost(first, key, postBody),
      firstPost
    );

    expectReplay(
      await submitRecord(first, key, recordBody),
      firstRecord
    );

    expectReplay(
      await submitPost(second, key, postBody),
      secondPost
    );

    expect(await readPosts()).toEqual(postsBefore);

    expect(await readRecords()).toEqual(recordsBefore);

    expect(await readRevision(first.id))
      .toBe(firstRevision);

    expect(await readRevision(second.id))
      .toBe(secondRevision);

    expect(await countStamps())
      .toBe(stampsBefore);

    await expectScopeMatrix(
      [first.id, second.id],
      2,
      [201, 201, 201, 201]
    );
  });
});
