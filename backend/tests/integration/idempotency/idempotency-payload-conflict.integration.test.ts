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



function expectPayloadConflict(response: HttpResult) {
  const serialized = JSON.stringify(response.body);

  expect(response.status, serialized)
    .toBe(409);

  expect(serialized).toContain(
    JSON.stringify("IDEMPOTENCY_PAYLOAD_MISMATCH")
  );

  expect(response.body)
    .not.toHaveProperty("data");
}

async function readCompleteLedgerState(
  source: DataSource
) {
  expect(process.env.NODE_ENV).toBe("test");

  const database = await source.query(
    "SELECT DATABASE() AS database_name"
  );

  expect(database[0].database_name)
    .toBe("hobbystamp_test");

  const metadata = resolveLedgerMetadata(source);

  const rows = await source.query(
    "SELECT * FROM `" + metadata.table + "`"
  );

  return rows.map(
    (row: unknown) => JSON.stringify(row)
  ).sort();
}

describe("Post idempotency payload conflict integration", () => {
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



  function postPayload(hobbyId: number) {
    return {
      hobbyId,
      title: "Idempotent post",
      content: "Only one post should be created."
    };
  }

  async function submitPost(
    token: string,
    key: string,
    body: Record<string, unknown>
  ) {
    return runtime.createClient().post(
      "/api/posts",
      {
        accessToken: token,
        idempotencyKey: key,
        body
      }
    );
  }

  async function readPostRows() {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      "SELECT id, title, content, hobby_id, user_id FROM posts ORDER BY id"
    );
  }



  type ChangedField = "title" | "content" | "hobbyId";

  async function verifyPostConflict(
    field: ChangedField
  ) {
    const owner = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    const key = randomUUID();

    const originalBody = postPayload(hobbyId);

    const first = await submitPost(
      owner,
      key,
      originalBody
    );

    expect(
      first.status,
      JSON.stringify(first.body)
    ).toBe(201);

    await expectCompletedLedger(
      source,
      1,
      [201]
    );

    const originalRows = await readPostRows();

    expect(originalRows).toHaveLength(1);

    const originalLedger =
      await readCompleteLedgerState(source);

    let changedBody: Record<string, unknown>;

    switch (field) {
      case "title":
        changedBody = {
          ...originalBody,
          title: "Conflicting post title"
        };
        break;

      case "content":
        changedBody = {
          ...originalBody,
          content: "Conflicting post content."
        };
        break;

      case "hobbyId": {
        const otherHobbyId = await createHobby();

        expect(otherHobbyId).not.toBe(hobbyId);

        changedBody = {
          ...originalBody,
          hobbyId: otherHobbyId
        };
        break;
      }
    }

    for (let index = 0; index < 2; index++) {
      const conflict = await submitPost(
        owner,
        key,
        changedBody
      );

      expectPayloadConflict(conflict);

      expect(await readPostRows())
        .toEqual(originalRows);

      expect(await readCompleteLedgerState(source))
        .toEqual(originalLedger);

      await expectCompletedLedger(
        source,
        1,
        [201]
      );
    }

    const replayed = await submitPost(
      owner,
      key,
      originalBody
    );

    expectReplay(replayed, first);

    expect(await readPostRows())
      .toEqual(originalRows);

    expect(await readCompleteLedgerState(source))
      .toEqual(originalLedger);
  }

  it("rejects reuse of the same key with a different post title", async () => {
    await verifyPostConflict("title");
  });

  it("rejects reuse of the same key with different post content", async () => {
    await verifyPostConflict("content");
  });

  it("rejects reuse of the same key with a different hobby id", async () => {
    await verifyPostConflict("hobbyId");
  });

  async function submitUpdate(
    owner: string,
    postId: number,
    key: string,
    body: Record<string, unknown>
  ) {
    return runtime.createClient().put(
      "/api/posts/" + postId,
      {
        accessToken: owner,
        idempotencyKey: key,
        body
      }
    );
  }

  it("rejects conflicting update payloads without modifying the completed update", async () => {
    const owner = await loginUser();

    const hobbyId = await createHobby();

    const postId = await createPost(
      owner,
      hobbyId
    );

    const source = runtime.getDataSource();

    const key = randomUUID();

    const originalBody = {
      hobbyId,
      title: "First completed update",
      content: "Original completed update content."
    };

    const first = await submitUpdate(
      owner,
      postId,
      key,
      originalBody
    );

    expect(
      [200, 204],
      JSON.stringify(first.body)
    ).toContain(first.status);

    const originalRows = await readPostRows();

    expect(originalRows).toHaveLength(1);

    expect(originalRows[0].title)
      .toBe(originalBody.title);

    const originalLedger =
      await readCompleteLedgerState(source);

    await expectCompletedLedger(
      source,
      2,
      [201, first.status]
    );

    const conflict = await submitUpdate(
      owner,
      postId,
      key,
      {
        ...originalBody,
        title: "Conflicting update title",
        content: "This update must not be committed."
      }
    );

    expectPayloadConflict(conflict);

    expect(await readPostRows())
      .toEqual(originalRows);

    expect(await readCompleteLedgerState(source))
      .toEqual(originalLedger);

    const replayed = await submitUpdate(
      owner,
      postId,
      key,
      originalBody
    );

    expectReplay(replayed, first);

    expect(await readPostRows())
      .toEqual(originalRows);

    expect(await readCompleteLedgerState(source))
      .toEqual(originalLedger);

    await expectCompletedLedger(
      source,
      2,
      [201, first.status]
    );
  });
});

describe("Hobby record idempotency payload conflict integration", () => {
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



  async function readRecordState(userId: number) {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      "SELECT * FROM hobby_records WHERE user_id = ? ORDER BY id",
      [userId]
    );

    return rows.map(
      (row: unknown) => JSON.stringify(row)
    );
  }

  it("rejects conflicting hobby record goal status without duplicate effects", async () => {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const source = runtime.getDataSource();

    const key = randomUUID();

    const originalBody = recordPayload(
      hobbyId,
      {
        title: "Completed hobby activity",
        content: "Original hobby activity record.",
        goalAchieved: true
      }
    );

    const first = await submitRecord(
      user,
      key,
      originalBody
    );

    expect(
      first.status,
      JSON.stringify(first.body)
    ).toBe(201);

    expect(await countRecords(user.id)).toBe(1);

    const originalRecords =
      await readRecordState(user.id);

    const originalStampCount =
      await countStamps();

    const originalRevision =
      await readRevision(user.id);

    const originalLedger =
      await readCompleteLedgerState(source);

    await expectCompletedLedger(
      source,
      1,
      [201]
    );

    const changedBody = {
      ...originalBody,
      goalAchieved: false
    };

    for (let index = 0; index < 2; index++) {
      const conflict = await submitRecord(
        user,
        key,
        changedBody
      );

      expectPayloadConflict(conflict);

      expect(await countRecords(user.id))
        .toBe(1);

      expect(await readRecordState(user.id))
        .toEqual(originalRecords);

      expect(await countStamps())
        .toBe(originalStampCount);

      expect(await readRevision(user.id))
        .toBe(originalRevision);

      expect(await readCompleteLedgerState(source))
        .toEqual(originalLedger);
    }

    const replayed = await submitRecord(
      user,
      key,
      originalBody
    );

    expectReplay(replayed, first);

    expect(await countRecords(user.id)).toBe(1);

    expect(await countStamps())
      .toBe(originalStampCount);

    expect(await readRevision(user.id))
      .toBe(originalRevision);

    expect(await readRecordState(user.id))
      .toEqual(originalRecords);

    expect(await readCompleteLedgerState(source))
      .toEqual(originalLedger);

    await expectCompletedLedger(
      source,
      1,
      [201]
    );
  });
});
