import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";

import { useRealTestApplication } from "../../helpers/real-app.helper";
import { withMockAi } from "../../helpers/real-ai.helper";
import { createAiProviderMock } from "../../helpers/ai-fault.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";



type ProviderMock = ReturnType<typeof createAiProviderMock>;

function holdNextProviderResponse(
  mock: ProviderMock,
  content: string
) {
  let signalEntered!: () => void;
  let signalRelease!: () => void;

  const entered = new Promise<void>(resolve => {
    signalEntered = resolve;
  });

  const released = new Promise<void>(resolve => {
    signalRelease = resolve;
  });

  mock.generate.mockImplementationOnce(async () => {
    signalEntered();

    await released;

    return {
      content,
      finishReason: "stop"
    };
  });

  return {
    entered,
    release: signalRelease
  };
}

async function mutateWhileProviderIsPending<T>(
  mock: ProviderMock,
  originalContent: string,
  request: () => Promise<T>,
  mutate: () => Promise<void>
): Promise<T> {
  const gate = holdNextProviderResponse(
    mock,
    originalContent
  );

  const pending = request();

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      gate.entered,

      pending.then(() => {
        throw new Error(
          "AI request finished before entering provider gate"
        );
      }),

      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error("Provider gate was not reached")
          );
        }, 5000);
      })
    ]);

    expect(mock.callCount()).toBe(1);

    await mutate();

    expect(mock.callCount()).toBe(1);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }

    gate.release();

    await pending.catch(() => undefined);
  }

  return pending;
}

function expectGuardError(
  response: {
    status: number;
    body: unknown;
  },
  status: number,
  code: string
) {
  const serialized = JSON.stringify(response.body);

  expect(response.status, serialized).toBe(status);

  expect(serialized).toContain(
    JSON.stringify(code)
  );

  expect(response.body).not.toHaveProperty("data");
}

describe("Post stale AI result guard integration", () => {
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



  it("rejects stale summary after a post changes during provider execution", async () => {
    const owner = await loginUser();
    const hobbyId = await createHobby();
    const postId = await createPost(owner, hobbyId);

    const mock = createAiProviderMock([
      success(SECOND_SUMMARY)
    ]);

    await withMockAi(mock, async () => {
      const before = await readCache(postId);

      expect(before.ai_summary).toBeNull();

      const stale = await mutateWhileProviderIsPending(
        mock,
        FIRST_SUMMARY,
        () => requestSummary(owner, postId),
        async () => {
          const updated = await updatePost(
            owner,
            postId,
            hobbyId,
            "Changed while AI is running",
            "Updated source content while provider is pending."
          );

          expect(
            [200, 204],
            JSON.stringify(updated.body)
          ).toContain(updated.status);

          const edited = await readCache(postId);

          expect(edited.title)
            .toBe("Changed while AI is running");

          expect(edited.ai_summary).toBeNull();
        }
      );

      expectGuardError(
        stale,
        409,
        "AI_SOURCE_CHANGED"
      );

      const rejected = await readCache(postId);

      expect(rejected.ai_summary).toBeNull();
      expect(rejected.source_hash).toBeNull();
      expect(rejected.cache_hash).toBeNull();
      expect(rejected.generated_ms).toBeNull();
      expect(rejected.expires_ms).toBeNull();

      expect(mock.callCount()).toBe(1);

      expectSummary(
        await requestSummary(owner, postId),
        SECOND_SUMMARY
      );

      const regenerated = await readCache(postId);

      await expectValidCache(
        regenerated,
        SECOND_SUMMARY
      );

      expect(regenerated.title)
        .toBe("Changed while AI is running");

      expectSummary(
        await requestSummary(owner, postId),
        SECOND_SUMMARY
      );

      expect(mock.callCount()).toBe(2);
      expect(mock.pendingCount()).toBe(0);

      expect(await readCache(postId))
        .toEqual(regenerated);
    });
  });

  it("rejects summary persistence after the source post is deleted", async () => {
    const owner = await loginUser();
    const hobbyId = await createHobby();
    const postId = await createPost(owner, hobbyId);

    const mock = createAiProviderMock([]);

    await withMockAi(mock, async () => {
      const stale = await mutateWhileProviderIsPending(
        mock,
        FIRST_SUMMARY,
        () => requestSummary(owner, postId),
        async () => {
          const deleted = await runtime.createClient().delete(
            "/api/posts/" + postId,
            {
              accessToken: owner,
              idempotencyKey: randomUUID()
            }
          );

          expect(
            [200, 204],
            JSON.stringify(deleted.body)
          ).toContain(deleted.status);
        }
      );

      expectGuardError(
        stale,
        404,
        "POST_NOT_FOUND"
      );

      await assertSafeDatabase();

      const rows = await runtime.getDataSource().query(
        "SELECT COUNT(*) AS total FROM posts WHERE id = ?",
        [postId]
      );

      expect(Number(rows[0].total)).toBe(0);

      expectGuardError(
        await requestSummary(owner, postId),
        404,
        "POST_NOT_FOUND"
      );

      expect(mock.callCount()).toBe(1);
      expect(mock.pendingCount()).toBe(0);
    });
  });
});

describe("Hobby stale AI result guard integration", () => {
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



  async function expectNoAnalysisCache(userId: number) {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS total FROM ai_hobby_analysis_cache WHERE user_id = ?",
      [userId]
    );

    expect(Number(rows[0].total)).toBe(0);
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

  async function verifyStaleAnalysis(
    mode: "create" | "date"
  ) {
    const user = await loginUser();
    const hobbyId = await createHobby();

    const recordId = await createRecord(
      user,
      hobbyId
    );

    const beforeRevision = await readRevision(user.id);

    const mock = createAiProviderMock([
      success(SECOND)
    ]);

    await withMockAi(mock, async () => {
      await expectNoAnalysisCache(user.id);

      const stale = await mutateWhileProviderIsPending(
        mock,
        JSON.stringify(FIRST),
        () => requestAnalysis(user),
        async () => {
          if (mode === "create") {
            await createRecord(user, hobbyId, {
              title: "New activity during AI execution",
              content: "Created while provider was pending."
            });
          } else {
            await updateRecord(
              user,
              recordId,
              hobbyId,
              {
                activityDate: "2026-12-02"
              }
            );
          }

          expect(await readRevision(user.id))
            .toBe(beforeRevision + 1n);

          await expectNoAnalysisCache(user.id);
        }
      );

      expectGuardError(
        stale,
        409,
        "AI_SOURCE_CHANGED"
      );

      await expectNoAnalysisCache(user.id);

      expect(mock.callCount()).toBe(1);

      const expectedCount = mode === "create"
        ? 2
        : 1;

      expect(await countRecords(user.id))
        .toBe(expectedCount);

      await expectAnalysis(
        user,
        SECOND,
        expectedCount
      );

      const regenerated = await expectCache(
        user,
        SECOND,
        expectedCount
      );

      expect(BigInt(regenerated.source_revision))
        .toBe(beforeRevision + 1n);

      expect(mock.callCount()).toBe(2);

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

  it("rejects stale analysis when a record is created during provider execution", async () => {
    await verifyStaleAnalysis("create");
  });

  it("rejects stale analysis on date-only revision change during provider execution", async () => {
    await verifyStaleAnalysis("date");
  });

  it("rejects stale analysis after the final hobby record is deleted", async () => {
    const user = await loginUser();
    const hobbyId = await createHobby();

    const recordId = await createRecord(
      user,
      hobbyId
    );

    const initialRevision = await readRevision(user.id);

    const mock = createAiProviderMock([]);

    await withMockAi(mock, async () => {
      await expectNoAnalysisCache(user.id);

      const stale = await mutateWhileProviderIsPending(
        mock,
        JSON.stringify(FIRST),
        () => requestAnalysis(user),
        async () => {
          await deleteRecord(
            user,
            recordId
          );

          expect(await countRecords(user.id)).toBe(0);

          expect(await readRevision(user.id))
            .toBe(initialRevision + 1n);
        }
      );

      expectGuardError(
        stale,
        404,
        "HOBBY_RECORD_NOT_FOUND"
      );

      await expectNoAnalysisCache(user.id);

      expect(await countRecords(user.id)).toBe(0);

      expectGuardError(
        await requestAnalysis(user),
        404,
        "HOBBY_RECORD_NOT_FOUND"
      );

      expect(mock.callCount()).toBe(1);
      expect(mock.pendingCount()).toBe(0);

      await expectNoAnalysisCache(user.id);
    });
  });
});
