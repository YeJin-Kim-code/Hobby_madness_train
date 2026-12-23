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


describe("Idempotency response loss and critical CRUD integration", () => {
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



  type CrudMode =
    "create" |
    "update" |
    "delete";

  class SimulatedResponseLoss extends Error {
    constructor() {
      super(
        "Transport response lost after server completion"
      );

      this.name = "SimulatedResponseLoss";
    }
  }

  async function readCompletedKey(
    userId: number,
    scope: string,
    key: string
  ) {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      `
      SELECT
        CAST(id AS CHAR) AS id,
        status,
        request_fingerprint,
        response_status_code,
        CAST(response_body AS CHAR) AS response_body,
        owner_token,
        lease_expires_at
      FROM idempotency_records
      WHERE user_id = ?
        AND api_scope = ?
        AND idempotency_key = ?
      `,
      [userId, scope, key]
    );

    expect(rows).toHaveLength(1);

    return rows[0];
  }

  async function readDomainSnapshot() {
    await assertSafeDatabase();

    const tables = [
      "posts",
      "hobby_records",
      "stamps",
      "comments",
      "idempotency_records"
    ];

    const snapshot: Record<string, string[]> = {};

    for (const table of tables) {
      const rows = await runtime.getDataSource().query(
        "SELECT * FROM `" + table + "`"
      );

      snapshot[table] = rows.map(
        (row: unknown) => JSON.stringify(row)
      ).sort();
    }

    return snapshot;
  }

  async function verifyResponseLoss<
    T extends HttpResult
  >(
    user: User,
    scope: string,
    key: string,
    expectedStatuses: number[],
    send: () => Promise<T>,
    afterCommit: (response: T) => Promise<void>
  ) {
    // This response is visible only to the test oracle.
    // The simulated caller receives a transport error.
    let initialResponse: T | undefined;

    async function sendAndLoseResponse() {
      const response = await send();

      expect(
        expectedStatuses,
        JSON.stringify(response.body)
      ).toContain(response.status);

      initialResponse = response;

      throw new SimulatedResponseLoss();
    }

    await expect(
      sendAndLoseResponse()
    ).rejects.toBeInstanceOf(
      SimulatedResponseLoss
    );

    const original = initialResponse;

    if (!original) {
      throw new Error(
        "Server completion was not observed"
      );
    }

    await afterCommit(original);

    const ledger = await readCompletedKey(
      user.id,
      scope,
      key
    );

    expect(ledger.status)
      .toBe("COMPLETED");

    expect(Number(ledger.response_status_code))
      .toBe(original.status);

    expect(ledger.request_fingerprint)
      .toMatch(/^[0-9a-f]{64}$/);

    expect(ledger.owner_token).toBeNull();

    expect(ledger.lease_expires_at).toBeNull();

    if (original.status !== 204) {
      expect(typeof ledger.response_body)
        .toBe("string");

      expect(
        JSON.parse(ledger.response_body)
      ).toEqual(original.body);
    }

    const committedState =
      await readDomainSnapshot();

    for (let index = 0; index < 2; index++) {
      const replayed = await send();

      expectReplay(replayed, original);

      expect(
        await readCompletedKey(
          user.id,
          scope,
          key
        )
      ).toEqual(ledger);

      expect(await readDomainSnapshot())
        .toEqual(committedState);
    }
  }

  async function submitPostDelete(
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

  async function seedPost(
    user: User,
    hobbyId: number
  ) {
    const created = await submitPost(
      user,
      randomUUID(),
      postPayload(hobbyId)
    );

    expect(
      created.status,
      JSON.stringify(created.body)
    ).toBe(201);

    const id = Number(created.body.data.id);

    expect(Number.isSafeInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);

    return id;
  }

  async function verifyPostCrud(
    mode: CrudMode
  ) {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const key = randomUUID();

    const postId = mode === "create"
      ? 0
      : await seedPost(user, hobbyId);

    const body = {
      hobbyId,
      title: "Response loss post " + mode,
      content: "Post response loss recovery."
    };

    const scope = "POST_" + mode.toUpperCase();

    const send = () => {
      if (mode === "create") {
        return submitPost(
          user,
          key,
          body
        );
      }

      if (mode === "update") {
        return submitPostUpdate(
          user,
          postId,
          key,
          body
        );
      }

      return submitPostDelete(
        user,
        postId,
        key
      );
    };

    await verifyResponseLoss(
      user,
      scope,
      key,
      mode === "create"
        ? [201]
        : [200, 204],
      send,
      async response => {
        const rows = await readPosts();

        if (mode === "delete") {
          expect(rows).toHaveLength(0);
          return;
        }

        expect(rows).toHaveLength(1);

        const row = rows[0];

        if (!row) {
          throw new Error("Committed post not found");
        }

        expect(row.title).toBe(body.title);
        expect(row.content).toBe(body.content);

        expect(Number(row.user_id))
          .toBe(user.id);

        expect(Number(row.hobby_id))
          .toBe(hobbyId);

        if (mode === "create") {
          expect(Number(row.id))
            .toBe(Number(response.body.data.id));
        } else {
          expect(Number(row.id))
            .toBe(postId);
        }
      }
    );
  }

  it.each([
    "create",
    "update",
    "delete"
  ] as const)(
    "replays a lost post %s response without duplicate mutation",
    async mode => {
      await verifyPostCrud(mode);
    }
  );

  async function submitRecordUpdate(
    user: User,
    recordId: number,
    hobbyId: number,
    key: string,
    overrides: Record<string, unknown>
  ) {
    return runtime.createClient().patch(
      "/api/hobby-records/" + recordId,
      {
        accessToken: user.token,
        idempotencyKey: key,
        body: recordUpdatePayload(hobbyId, overrides)
      }
    );
  }

  async function submitRecordDelete(
    user: User,
    recordId: number,
    key: string
  ) {
    return runtime.createClient().delete(
      "/api/hobby-records/" + recordId,
      {
        accessToken: user.token,
        idempotencyKey: key
      }
    );
  }

  async function verifyHobbyCrud(
    mode: CrudMode
  ) {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const seededRecord = await createRecord(
      user,
      hobbyId,
      {
        title: "Initial record",
        content: "Initial state before response loss."
      }
    );

    const revisionBefore =
      await readRevision(user.id);

    const key = randomUUID();

    const overrides = {
      title: "Response loss record " + mode,
      content: "Hobby record response loss recovery.",
      goalAchieved: true
    };

    const body = recordPayload(
      hobbyId,
      overrides
    );

    const scope =
      "HOBBY_RECORD_" + mode.toUpperCase();

    const send = () => {
      if (mode === "create") {
        return submitRecord(
          user,
          key,
          body
        );
      }

      if (mode === "update") {
        return submitRecordUpdate(
          user,
          seededRecord,
          hobbyId,
          key,
          overrides
        );
      }

      return submitRecordDelete(
        user,
        seededRecord,
        key
      );
    };

    await verifyResponseLoss(
      user,
      scope,
      key,
      mode === "create"
        ? [201]
        : [200, 204],
      send,
      async response => {
        const expectedCount =
          mode === "create"
            ? 2
            : mode === "delete"
              ? 0
              : 1;

        expect(await countRecords(user.id))
          .toBe(expectedCount);

        expect(await readRevision(user.id))
          .toBe(revisionBefore + 1n);

        const rows = await readRecords();

        expect(rows)
          .toHaveLength(expectedCount);

        if (mode === "delete") {
          return;
        }

        const recordId = mode === "create"
          ? Number(response.body.data.id)
          : seededRecord;

        const row = rows.find(
          item => Number(item.id) === recordId
        );

        expect(row).toBeDefined();

        expect(row?.title).toBe(overrides.title);

        expect(row?.content).toBe(overrides.content);

        expect(Number(row?.user_id))
          .toBe(user.id);
      }
    );

    expect(await readRevision(user.id))
      .toBe(revisionBefore + 1n);
  }

  it.each([
    "create",
    "update",
    "delete"
  ] as const)(
    "replays a lost hobby record %s response without duplicate side effects",
    async mode => {
      await verifyHobbyCrud(mode);
    }
  );

  async function submitComment(
    user: User,
    postId: number,
    key: string,
    content: string
  ) {
    return runtime.createClient().post(
      "/api/posts/" + postId + "/comments",
      {
        accessToken: user.token,
        idempotencyKey: key,
        body: {
          content
        }
      }
    );
  }

  async function submitCommentUpdate(
    user: User,
    commentId: number,
    key: string,
    content: string
  ) {
    return runtime.createClient().patch(
      "/api/comments/" + commentId,
      {
        accessToken: user.token,
        idempotencyKey: key,
        body: {
          content
        }
      }
    );
  }

  async function submitCommentDelete(
    user: User,
    commentId: number,
    key: string
  ) {
    return runtime.createClient().delete(
      "/api/comments/" + commentId,
      {
        accessToken: user.token,
        idempotencyKey: key
      }
    );
  }

  async function readComments() {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      `
      SELECT id, post_id, user_id, content
      FROM comments
      ORDER BY id
      `
    ) as Promise<Array<{
      id: number | string;
      post_id: number | string;
      user_id: number | string;
      content: string;
    }>>;
  }

  async function seedComment(
    user: User,
    postId: number
  ) {
    const response = await submitComment(
      user,
      postId,
      randomUUID(),
      "Initial comment"
    );

    expect(
      response.status,
      JSON.stringify(response.body)
    ).toBe(201);

    const rows = await readComments();

    expect(rows).toHaveLength(1);

    const id = Number(rows[0]?.id);

    expect(Number.isSafeInteger(id)).toBe(true);

    expect(id).toBeGreaterThan(0);

    return id;
  }

  async function verifyCommentCrud(
    mode: CrudMode
  ) {
    const user = await loginUser();

    const hobbyId = await createHobby();

    const postId = await seedPost(
      user,
      hobbyId
    );

    const key = randomUUID();

    const commentId = mode === "create"
      ? 0
      : await seedComment(user, postId);

    const content =
      "Response loss comment " + mode;

    const scope =
      "COMMENT_" + mode.toUpperCase();

    const send = () => {
      if (mode === "create") {
        return submitComment(
          user,
          postId,
          key,
          content
        );
      }

      if (mode === "update") {
        return submitCommentUpdate(
          user,
          commentId,
          key,
          content
        );
      }

      return submitCommentDelete(
        user,
        commentId,
        key
      );
    };

    await verifyResponseLoss(
      user,
      scope,
      key,
      mode === "create"
        ? [201]
        : [200, 204],
      send,
      async () => {
        const rows = await readComments();

        expect(await readPosts())
          .toHaveLength(1);

        if (mode === "delete") {
          expect(rows).toHaveLength(0);
          return;
        }

        expect(rows).toHaveLength(1);

        const row = rows[0];

        if (!row) {
          throw new Error("Committed comment missing");
        }

        expect(row.content).toBe(content);

        expect(Number(row.post_id))
          .toBe(postId);

        expect(Number(row.user_id))
          .toBe(user.id);

        if (mode === "update") {
          expect(Number(row.id))
            .toBe(commentId);
        }
      }
    );
  }

  it.each([
    "create",
    "update",
    "delete"
  ] as const)(
    "replays a lost comment %s response without duplicate mutation",
    async mode => {
      await verifyCommentCrud(mode);
    }
  );
});
