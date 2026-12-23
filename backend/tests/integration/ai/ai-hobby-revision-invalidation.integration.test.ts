import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";

import { useRealTestApplication } from "../../helpers/real-app.helper";
import { withMockAi } from "../../helpers/real-ai.helper";
import { createAiProviderMock } from "../../helpers/ai-fault.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

describe("Hobby record revision and AI cache invalidation integration", () => {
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

  type Mode = "create" | "update" | "delete" | "date";

  async function verifyMutation(mode: Mode) {
    const user = await loginUser();
    const hobbyId = await createHobby();

    const recordId = await createRecord(user, hobbyId);

    if (mode === "delete") {
      await createRecord(user, hobbyId, {
        title: "Independent remaining activity",
        content: "This activity remains after deletion."
      });
    }

    const initialCount = mode === "delete" ? 2 : 1;

    const mock = createAiProviderMock([
      success(FIRST),
      success(SECOND)
    ]);

    await withMockAi(mock, async () => {
      await expectAnalysis(user, FIRST, initialCount);

      const before = await expectCache(
        user,
        FIRST,
        initialCount
      );

      const initialRevision = await readRevision(user.id);

      await expectAnalysis(user, FIRST, initialCount);

      expect(mock.callCount()).toBe(1);

      let expectedCount = initialCount;

      switch (mode) {
        case "create":
          await createRecord(user, hobbyId, {
            title: "Newly created activity",
            content: "New hobby activity completed."
          });

          expectedCount = 2;
          break;

        case "update":
          await updateRecord(user, recordId, hobbyId, {
            title: "Updated hobby activity",
            content: "Updated activity description."
          });
          break;

        case "delete":
          await deleteRecord(user, recordId);
          expectedCount = 1;
          break;

        case "date":
          await updateRecord(user, recordId, hobbyId, {
            activityDate: "2026-12-02"
          });
          break;
      }

      const changedRevision = await readRevision(user.id);

      expect(changedRevision)
        .toBe(initialRevision + 1n);

      expect(await countRecords(user.id))
        .toBe(expectedCount);

      expect(mock.callCount()).toBe(1);

      await expectAnalysis(
        user,
        SECOND,
        expectedCount
      );

      expect(mock.callCount()).toBe(2);

      const regenerated = await expectCache(
        user,
        SECOND,
        expectedCount
      );

      expect(regenerated.source_revision)
        .not.toBe(before.source_revision);

      if (mode === "date") {
        expect(regenerated.source_hash)
          .toBe(before.source_hash);

        expect(regenerated.cache_hash)
          .toBe(before.cache_hash);
      } else {
        expect(regenerated.source_hash)
          .not.toBe(before.source_hash);

        expect(regenerated.cache_hash)
          .not.toBe(before.cache_hash);
      }

      await expectAnalysis(
        user,
        SECOND,
        expectedCount
      );

      expect(mock.callCount()).toBe(2);
      expect(mock.pendingCount()).toBe(0);

      expect(await readCache(user.id))
        .toEqual(regenerated);
    });
  }

  it("increments revision and invalidates cache after record creation", async () => {
    await verifyMutation("create");
  });

  it("increments revision and invalidates cache after record update", async () => {
    await verifyMutation("update");
  });

  it("increments revision and invalidates cache after record deletion", async () => {
    await verifyMutation("delete");
  });

  it("invalidates cache on date-only change even when hashes remain equal", async () => {
    await verifyMutation("date");
  });

  it("preserves another user's revision and analysis cache", async () => {
    const first = await loginUser();
    const second = await loginUser();

    const hobbyId = await createHobby();

    await createRecord(first, hobbyId);
    await createRecord(second, hobbyId);

    const mock = createAiProviderMock([
      success(FIRST),
      success(FIRST),
      success(SECOND)
    ]);

    await withMockAi(mock, async () => {
      await expectAnalysis(first, FIRST, 1);
      await expectAnalysis(second, FIRST, 1);

      const firstBefore = await expectCache(first, FIRST, 1);
      const secondBefore = await expectCache(second, FIRST, 1);

      const firstRevision = await readRevision(first.id);
      const secondRevision = await readRevision(second.id);

      await createRecord(first, hobbyId, {
        title: "First user's new record"
      });

      expect(await readRevision(first.id))
        .toBe(firstRevision + 1n);

      expect(await readRevision(second.id))
        .toBe(secondRevision);

      await expectAnalysis(second, FIRST, 1);

      expect(mock.callCount()).toBe(2);

      expect(await readCache(second.id))
        .toEqual(secondBefore);

      await expectAnalysis(first, SECOND, 2);

      const regenerated = await expectCache(
        first,
        SECOND,
        2
      );

      expect(regenerated.source_hash)
        .not.toBe(firstBefore.source_hash);

      expect(await readCache(second.id))
        .toEqual(secondBefore);

      expect(await readRevision(second.id))
        .toBe(secondRevision);

      expect(mock.callCount()).toBe(3);
      expect(mock.pendingCount()).toBe(0);
    });
  });
});