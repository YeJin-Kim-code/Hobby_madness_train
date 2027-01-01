import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import {
  describe,
  it,
  expect
} from "vitest";

import { randomUUID } from "node:crypto";

import type {
  Hobby
} from "../../../src/entities/hobby.entity";

import {
  useRealTestApplication
} from "../../helpers/real-app.helper";

import {
  createAiProviderMock
} from "../../helpers/ai-fault.helper";

import {
  withMockAi,
  TEST_AI_MODEL
} from "../../helpers/real-ai.helper";

import {
  createUserFixture
} from "../../fixtures/user.factory";

import {
  extractAccessToken
} from "../../helpers/auth-cookie.helper";

const ANALYSIS_TYPE = "Explorer";

const DESCRIPTION =
  "\uB2E4\uC591\uD55C \uCDE8\uBBF8\uC5D0 \uB3C4\uC804\uD569\uB2C8\uB2E4. " +
  "\uC0C8\uB85C\uC6B4 \uACBD\uD5D8\uC744 \uC990\uAE41\uB2C8\uB2E4.";

const ANALYSIS_RESULT = {
  type: ANALYSIS_TYPE,
  description: DESCRIPTION
};

describe("Per-user AI usage limit integration", () => {
  const runtime = useRealTestApplication();

  async function assertSafeDatabase() {
    expect(process.env.NODE_ENV).toBe("test");

    const source = runtime.getDataSource();

    expect(source.isInitialized).toBe(true);

    const rows = await source.query(
      "SELECT DATABASE() AS db, CURRENT_USER() AS account"
    );

    expect(rows[0]?.db).toBe("hobbystamp_test");

    expect(getAllowedTestDatabaseAccounts(loadTestEnvironment())).toContain(rows[0]?.account);
  }

  async function setupUser() {
    await assertSafeDatabase();

    const fixture = createUserFixture();
    const client = runtime.createClient();

    const signup = await client.post(
      "/api/auth/signup",
      {
        body: {
          email: fixture.email,
          password: fixture.password,
          nickname: fixture.nickname
        }
      }
    );

    expect(signup.status).toBe(201);

    const login = await client.post(
      "/api/auth/login",
      {
        body: {
          email: fixture.email,
          password: fixture.password
        }
      }
    );

    expect(login.status).toBe(200);

    const token = extractAccessToken(login);

    const claims = JSON.parse(
      Buffer.from(
        token.split(".")[1]!,
        "base64url"
      ).toString("utf8")
    ) as { sub: string | number };

    const userId = Number(claims.sub);

    expect(Number.isSafeInteger(userId)).toBe(true);
    expect(userId).toBeGreaterThan(0);

    return {
      client,
      fixture,
      token,
      userId
    };
  }

  async function createHobby(name: string) {
    await assertSafeDatabase();

    const repository = runtime
      .getDataSource()
      .getRepository<Hobby>("Hobby");

    return repository.save(
      repository.create({
        name,
        description: null
      })
    );
  }

  async function createRecord(
    user: Awaited<ReturnType<typeof setupUser>>,
    hobbyId: number,
    overrides: Record<string, unknown> = {}
  ) {
    const payload = {
      hobbyId,
      title: "AI hobby analysis activity",
      content: "Completed a hobby activity successfully.",
      activityDate: "2026-12-01",
      goalAchieved: false,
      ...overrides
    };

    const response = await user.client.post(
      "/api/hobby-records",
      {
        accessToken: user.token,
        idempotencyKey: randomUUID(),
        body: payload
      }
    );

    expect(response.status).toBe(201);
    expect(response.body.data).toBeDefined();

    return {
      payload,
      data: response.body.data
    };
  }

  function successMock() {
    return createAiProviderMock([
      {
        kind: "success",
        content: JSON.stringify(ANALYSIS_RESULT),
        finishReason: "stop"
      }
    ]);
  }

  async function requestAnalysis(
    user: Awaited<ReturnType<typeof setupUser>>,
    mock: ReturnType<typeof successMock>
  ) {
    return withMockAi(
      mock,
      () => user.client.post(
        "/api/ai/me/hobby-analysis",
        {
          accessToken: user.token,
          body: {}
        }
      )
    );
  }

  function assertProviderCall(
    mock: ReturnType<typeof successMock>
  ) {
    expect(mock.callCount()).toBe(1);
    expect(mock.pendingCount()).toBe(0);

    const request =
      mock.generate.mock.calls[0]?.[0];

    expect(request).toEqual(
      expect.objectContaining({
        operation: "HOBBY_ANALYSIS",
        responseFormat: "json",
        systemPrompt: expect.any(String),
        userPrompt: expect.any(String)
      })
    );

    expect(process.env.AI_ENABLED).toBe("false");

    return request;
  }

  async function readAnalysisCache(userId: number) {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const matches = source.entityMetadatas.filter(
      metadata =>
        /ai.*hobby.*analysis.*cache/i.test(
          metadata.tableName
        )
    );

    expect(matches).toHaveLength(1);

    const metadata = matches[0]!;

    const ownerColumn = metadata.columns.find(
      column =>
        column.databaseName === "user_id" ||
        column.databaseName === "userId" ||
        column.propertyName === "userId"
    );

    if (!ownerColumn) {
      throw new Error(
        "AI analysis cache owner column not found"
      );
    }

    const tableName = metadata.tableName;
    const columnName = ownerColumn.databaseName;

    if (
      !/^[A-Za-z0-9_]+$/.test(tableName) ||
      !/^[A-Za-z0-9_]+$/.test(columnName)
    ) {
      throw new Error("Unsafe cache metadata");
    }

    return source.query(
      "SELECT * FROM " + tableName +
      " WHERE " + columnName + " = ?",
      [userId]
    ) as Promise<Record<string, unknown>[]>;
  }

  function storedValues(value: unknown): unknown[] {
    if (value === null || value === undefined) {
      return [];
    }

    if (typeof value === "string") {
      const values: unknown[] = [value];

      if (/^[\[{]/.test(value.trim())) {
        try {
          values.push(
            ...storedValues(JSON.parse(value))
          );
        } catch {
          // Ordinary string value.
        }
      }

      return values;
    }

    if (Buffer.isBuffer(value)) {
      return storedValues(value.toString("utf8"));
    }

    if (Array.isArray(value)) {
      return value.flatMap(storedValues);
    }

    if (typeof value === "object") {
      if (value instanceof Date) {
        return [value];
      }

      return Object.values(value)
        .flatMap(storedValues);
    }

    return [value];
  }

  const POST_SUMMARY =
    "\uCDE8\uBBF8 \uD65C\uB3D9\uC744 \uC644\uB8CC\uD588\uC2B5\uB2C8\uB2E4.";

  type TestUser =
    Awaited<ReturnType<typeof setupUser>>;

  async function createPublicPost(
    user: TestUser,
    hobbyId: number
  ) {
    const response = await user.client.post(
      "/api/posts",
      {
        accessToken: user.token,
        idempotencyKey: randomUUID(),
        body: {
          hobbyId,
          title: "AI authorization public post",
          content: "Public hobby activity content."
        }
      }
    );

    expect(response.status).toBe(201);

    const id = Number(response.body.data.id);

    expect(Number.isSafeInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);

    return id;
  }

  function summaryPath(id: number | string) {
    return "/api/ai/posts/" + id + "/summary";
  }

  function expectAiError(
    response: {
      status: number;
      body: any;
    },
    status: number,
    code?: string
  ) {
    expect(response.status).toBe(status);
    expect(response.body.success).toBe(false);
    expect(response.body.data).toBeUndefined();

    if (code !== undefined) {
      expect(response.body.code).toBe(code);
    }
  }

  function expectNoProviderCall(
    mock: ReturnType<typeof createAiProviderMock>
  ) {
    expect(mock.callCount()).toBe(0);
    expect(process.env.AI_ENABLED).toBe("false");
  }

  async function readPostSummary(postId: number) {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      "SELECT ai_summary FROM posts WHERE id = ?",
      [postId]
    );

    expect(rows).toHaveLength(1);

    return rows[0]?.ai_summary;
  }

  const SUMMARY_LIMIT = 20;
  const ANALYSIS_LIMIT = 5;

  function usageDate() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  }

  function createSummaryMock(count: number) {
    return createAiProviderMock(
      Array.from(
        { length: count },
        () => ({
          kind: "success" as const,
          content: POST_SUMMARY,
          finishReason: "stop"
        })
      )
    );
  }

  function createAnalysisMock(count: number) {
    return createAiProviderMock(
      Array.from(
        { length: count },
        () => ({
          kind: "success" as const,
          content: JSON.stringify(ANALYSIS_RESULT),
          finishReason: "stop"
        })
      )
    );
  }

  async function requestSummary(
    user: TestUser,
    postId: number
  ) {
    return user.client.post(
      summaryPath(postId),
      {
        accessToken: user.token,
        body: {}
      }
    );
  }

  async function sendAnalysis(user: TestUser) {
    return user.client.post(
      "/api/ai/me/hobby-analysis",
      {
        accessToken: user.token,
        body: {}
      }
    );
  }

  async function addUniqueRecord(
    user: TestUser,
    hobbyId: number,
    index: number
  ) {
    return createRecord(
      user,
      hobbyId,
      {
        title: "Quota activity " + index,
        content: "Unique quota activity number " + index
      }
    );
  }

  function expectQuotaError(response: {
    status: number;
    body: any;
  }) {
    expectAiError(
      response,
      429,
      "AI_RATE_LIMIT_EXCEEDED"
    );
  }

  function expectSummarySuccess(response: {
    status: number;
    body: any;
  }) {
    expect(response.status).toBe(200);

    expect(response.body.data).toEqual({
      summary: POST_SUMMARY
    });
  }

  function expectAnalysisSuccess(response: {
    status: number;
    body: any;
  }) {
    expect(response.status).toBe(200);

    expect(response.body.data.type)
      .toBe(ANALYSIS_TYPE);

    expect(response.body.data.description)
      .toBe(DESCRIPTION);
  }

  it("enforces the exact per-user daily post summary limit and isolates other users and operations", async () => {
    const dateBefore = usageDate();

    const user = await setupUser();
    const otherUser = await setupUser();

    const hobby = await createHobby(
      "Summary quota integration hobby"
    );

    const hobbyId = Number(hobby.id);

    const postIds: number[] = [];

    for (let i = 0; i < SUMMARY_LIMIT + 1; i++) {
      const postId = await createPublicPost(
        user,
        hobbyId
      );

      postIds.push(postId);
    }

    expect(new Set(postIds).size)
      .toBe(SUMMARY_LIMIT + 1);

    const mock = createSummaryMock(
      SUMMARY_LIMIT + 1
    );

    const limitedPostId =
      postIds[SUMMARY_LIMIT]!;

    await withMockAi(mock, async () => {
      for (let i = 0; i < SUMMARY_LIMIT; i++) {
        const postId = postIds[i]!;

        expect(await readPostSummary(postId))
          .toBeNull();

        const response = await requestSummary(
          user,
          postId
        );

        expectSummarySuccess(response);

        expect(mock.callCount()).toBe(i + 1);

        expect(await readPostSummary(postId))
          .toBe(POST_SUMMARY);
      }

      expect(mock.callCount())
        .toBe(SUMMARY_LIMIT);

      expect(mock.pendingCount()).toBe(1);

      expect(await readPostSummary(limitedPostId))
        .toBeNull();

      for (let i = 0; i < 2; i++) {
        const rejected = await requestSummary(
          user,
          limitedPostId
        );

        expectQuotaError(rejected);

        expect(mock.callCount())
          .toBe(SUMMARY_LIMIT);

        expect(mock.pendingCount()).toBe(1);

        expect(await readPostSummary(limitedPostId))
          .toBeNull();
      }

      const otherResponse = await requestSummary(
        otherUser,
        limitedPostId
      );

      expectSummarySuccess(otherResponse);

      expect(mock.callCount())
        .toBe(SUMMARY_LIMIT + 1);

      expect(mock.pendingCount()).toBe(0);

      expect(await readPostSummary(limitedPostId))
        .toBe(POST_SUMMARY);
    });

    // Exhausting summary quota must not exhaust analysis quota.
    await addUniqueRecord(
      user,
      hobbyId,
      1
    );

    const analysisMock = successMock();

    const analysis = await requestAnalysis(
      user,
      analysisMock
    );

    expectAnalysisSuccess(analysis);

    expect(analysis.body.data.sampledRecordCount)
      .toBe(1);

    assertProviderCall(analysisMock);

    expect(process.env.AI_ENABLED)
      .toBe("false");

    expect(usageDate()).toBe(dateBefore);
  }, 120000);

  it("enforces the exact per-user daily hobby analysis limit and isolates other users and operations", async () => {
    const dateBefore = usageDate();

    const user = await setupUser();
    const otherUser = await setupUser();

    const hobby = await createHobby(
      "Analysis quota integration hobby"
    );

    const hobbyId = Number(hobby.id);

    const mock = createAnalysisMock(
      ANALYSIS_LIMIT + 1
    );

    await withMockAi(mock, async () => {
      for (let i = 0; i < ANALYSIS_LIMIT; i++) {
        await addUniqueRecord(
          user,
          hobbyId,
          i + 1
        );

        const response = await sendAnalysis(user);

        expectAnalysisSuccess(response);

        expect(response.body.data.sampledRecordCount)
          .toBe(i + 1);

        expect(response.body.data.stats.totalRecords)
          .toBe(i + 1);

        expect(mock.callCount()).toBe(i + 1);
      }

      expect(mock.callCount())
        .toBe(ANALYSIS_LIMIT);

      expect(mock.pendingCount()).toBe(1);

      // A new record invalidates the previous analysis cache.
      await addUniqueRecord(
        user,
        hobbyId,
        ANALYSIS_LIMIT + 1
      );

      for (let i = 0; i < 2; i++) {
        const rejected = await sendAnalysis(user);

        expectQuotaError(rejected);

        expect(mock.callCount())
          .toBe(ANALYSIS_LIMIT);

        expect(mock.pendingCount()).toBe(1);
      }

      await addUniqueRecord(
        otherUser,
        hobbyId,
        100
      );

      const otherResponse =
        await sendAnalysis(otherUser);

      expectAnalysisSuccess(otherResponse);

      expect(otherResponse.body.data.sampledRecordCount)
        .toBe(1);

      expect(otherResponse.body.data.stats.totalRecords)
        .toBe(1);

      expect(mock.callCount())
        .toBe(ANALYSIS_LIMIT + 1);

      expect(mock.pendingCount()).toBe(0);
    });

    // Exhausting analysis quota must not exhaust summary quota.
    const postId = await createPublicPost(
      user,
      hobbyId
    );

    const summaryMock = createSummaryMock(1);

    const summary = await withMockAi(
      summaryMock,
      () => requestSummary(user, postId)
    );

    expectSummarySuccess(summary);

    expect(summaryMock.callCount()).toBe(1);

    expect(summaryMock.pendingCount()).toBe(0);

    expect(await readPostSummary(postId))
      .toBe(POST_SUMMARY);

    expect(process.env.AI_ENABLED)
      .toBe("false");

    expect(usageDate()).toBe(dateBefore);
  }, 120000);
});
