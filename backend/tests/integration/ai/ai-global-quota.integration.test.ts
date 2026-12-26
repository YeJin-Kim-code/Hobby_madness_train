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

describe("Global AI usage limit integration", () => {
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

  const GLOBAL_LIMIT = 500;

  type GlobalUsageMetadata = {
    tableName: string;
    dateColumn: string;
    countColumn: string;
  };

  function safeIdentifier(value: string) {
    if (!/^[A-Za-z0-9_]+$/.test(value)) {
      throw new Error(
        "Unsafe SQL identifier: " + value
      );
    }

    return "`" + value + "`";
  }

  async function globalUsageMetadata():
    Promise<GlobalUsageMetadata> {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const matches = source.entityMetadatas.filter(
      metadata =>
        /ai.*global.*daily.*usage/i.test(
          metadata.name
        ) ||
        /ai.*global.*daily.*usage/i.test(
          metadata.tableName
        )
    );

    expect(matches).toHaveLength(1);

    const metadata = matches[0]!;

    function normalizedName(value: string) {
      return value
        .replace(/[^a-zA-Z0-9]/g, "")
        .toLowerCase();
    }

    const dateColumns = metadata.columns.filter(
      column =>
        [
          normalizedName(column.propertyName),
          normalizedName(column.databaseName)
        ].some(name =>
          [
            "usagedate",
            "date",
            "day",
            "usage day".replace(" ", ""),
            "quota date".replace(" ", "")
          ].includes(name)
        )
    );

    const countColumns = metadata.columns.filter(
      column =>
        [
          normalizedName(column.propertyName),
          normalizedName(column.databaseName)
        ].some(name =>
          /^(count|usagecount|usedcount|requestcount|totalcount|totalrequests|usedrequests|requestused|requestsused|used|usage|requestusage|requestscount|consumed|consumedcount|totalusage|totalused|usedquota|reservedcount|reservationcount|dailycount|requests|usedcalls|callcount|totalcalls|usageunits|usedunits|totalrequestcount|total)$/.test(name)
        )
    );

    if (
      dateColumns.length !== 1 ||
      countColumns.length !== 1
    ) {
      console.log(
        "Global quota metadata:",
        metadata.columns.map(column => ({
          property: column.propertyName,
          database: column.databaseName,
          type: String(column.type)
        }))
      );

      throw new Error(
        "Global quota column contract requires review"
      );
    }

    const result = {
      tableName: metadata.tableName,
      dateColumn: dateColumns[0]!.databaseName,
      countColumn: countColumns[0]!.databaseName
    };

    safeIdentifier(result.tableName);
    safeIdentifier(result.dateColumn);
    safeIdentifier(result.countColumn);

    if (result.dateColumn === result.countColumn) {
      throw new Error(
        "Invalid global quota metadata"
      );
    }

    return result;
  }

  async function readGlobalCount(
    date: string
  ): Promise<number> {
    await assertSafeDatabase();

    const metadata =
      await globalUsageMetadata();

    const table =
      safeIdentifier(metadata.tableName);

    const dateColumn =
      safeIdentifier(metadata.dateColumn);

    const countColumn =
      safeIdentifier(metadata.countColumn);

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT " + countColumn +
        " AS used_count FROM " + table +
        " WHERE " + dateColumn + " = ?",
        [date]
      );

    if (rows.length === 0) {
      return 0;
    }

    expect(rows).toHaveLength(1);

    const count = Number(rows[0]?.used_count);

    expect(Number.isSafeInteger(count)).toBe(true);
    expect(count).toBeGreaterThanOrEqual(0);

    return count;
  }

  async function prepareGlobalBoundary(
    date: string
  ) {
    await assertSafeDatabase();

    if (
      process.env.NODE_ENV !== "test" ||
      process.env.DB_HOST !== "127.0.0.1" ||
      process.env.DB_DATABASE !== "hobbystamp_test" ||
      process.env.DB_USERNAME !== "hobbystamp_test_user"
    ) {
      throw new Error(
        "Unsafe global quota fixture environment"
      );
    }

    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(usageDate()).toBe(date);

    // The first real API request must have created
    // today's global quota row.
    expect(await readGlobalCount(date)).toBe(1);

    const metadata =
      await globalUsageMetadata();

    const table =
      safeIdentifier(metadata.tableName);

    const dateColumn =
      safeIdentifier(metadata.dateColumn);

    const countColumn =
      safeIdentifier(metadata.countColumn);

    const result = await runtime
      .getDataSource()
      .query(
        "UPDATE " + table +
        " SET " + countColumn + " = ?" +
        " WHERE " + dateColumn + " = ?" +
        " AND " + countColumn + " = ?",
        [GLOBAL_LIMIT - 1, date, 1]
      );

    expect(Number(result.affectedRows)).toBe(1);

    expect(await readGlobalCount(date))
      .toBe(GLOBAL_LIMIT - 1);
  }

  it("enforces the shared global quota across users and AI operations after a summary reservation", async () => {
    const date = usageDate();

    const firstUser = await setupUser();
    const secondUser = await setupUser();

    const hobby = await createHobby(
      "Global quota summary boundary hobby"
    );

    const hobbyId = Number(hobby.id);

    const firstPostId = await createPublicPost(
      firstUser,
      hobbyId
    );

    const blockedPostId = await createPublicPost(
      secondUser,
      hobbyId
    );

    await addUniqueRecord(
      secondUser,
      hobbyId,
      1
    );

    expect(await readGlobalCount(date))
      .toBe(0);

    const mock = createAiProviderMock([
      {
        kind: "success",
        content: POST_SUMMARY,
        finishReason: "stop"
      },
      {
        kind: "success",
        content: JSON.stringify(ANALYSIS_RESULT),
        finishReason: "stop"
      }
    ]);

    await withMockAi(mock, async () => {
      // Create the real quota row through the API.
      const first = await requestSummary(
        firstUser,
        firstPostId
      );

      expectSummarySuccess(first);

      expect(mock.callCount()).toBe(1);

      expect(await readGlobalCount(date)).toBe(1);

      // Simulate previous service-wide usage.
      await prepareGlobalBoundary(date);

      // Another user and another operation must
      // consume the final available global unit.
      const last = await sendAnalysis(secondUser);

      expectAnalysisSuccess(last);

      expect(mock.callCount()).toBe(2);

      expect(await readGlobalCount(date))
        .toBe(GLOBAL_LIMIT);

      expect(await readPostSummary(blockedPostId))
        .toBeNull();

      // A different user still has personal quota,
      // but the service-wide limit is exhausted.
      const rejectedSummary = await requestSummary(
        firstUser,
        blockedPostId
      );

      expectQuotaError(rejectedSummary);

      expect(mock.callCount()).toBe(2);

      expect(await readPostSummary(blockedPostId))
        .toBeNull();

      expect(await readGlobalCount(date))
        .toBe(GLOBAL_LIMIT);

      // Change the analysis source to avoid cache hits.
      await addUniqueRecord(
        secondUser,
        hobbyId,
        2
      );

      const rejectedAnalysis =
        await sendAnalysis(secondUser);

      expectQuotaError(rejectedAnalysis);

      expect(mock.callCount()).toBe(2);

      expect(await readGlobalCount(date))
        .toBe(GLOBAL_LIMIT);
    });

    expect(mock.pendingCount()).toBe(0);

    expect(process.env.AI_ENABLED)
      .toBe("false");

    expect(usageDate()).toBe(date);
  }, 120000);

  it("enforces the shared global quota after an analysis reservation and preserves the exhausted counter", async () => {
    const date = usageDate();

    const firstUser = await setupUser();
    const secondUser = await setupUser();
    const thirdUser = await setupUser();

    const hobby = await createHobby(
      "Global quota analysis boundary hobby"
    );

    const hobbyId = Number(hobby.id);

    await addUniqueRecord(
      firstUser,
      hobbyId,
      1
    );

    await addUniqueRecord(
      thirdUser,
      hobbyId,
      1
    );

    const finalPostId = await createPublicPost(
      secondUser,
      hobbyId
    );

    const blockedPostId = await createPublicPost(
      thirdUser,
      hobbyId
    );

    expect(await readGlobalCount(date))
      .toBe(0);

    const mock = createAiProviderMock([
      {
        kind: "success",
        content: JSON.stringify(ANALYSIS_RESULT),
        finishReason: "stop"
      },
      {
        kind: "success",
        content: POST_SUMMARY,
        finishReason: "stop"
      }
    ]);

    await withMockAi(mock, async () => {
      const first = await sendAnalysis(firstUser);

      expectAnalysisSuccess(first);

      expect(mock.callCount()).toBe(1);

      expect(await readGlobalCount(date)).toBe(1);

      await prepareGlobalBoundary(date);

      const last = await requestSummary(
        secondUser,
        finalPostId
      );

      expectSummarySuccess(last);

      expect(mock.callCount()).toBe(2);

      expect(await readGlobalCount(date))
        .toBe(GLOBAL_LIMIT);

      expect(await readPostSummary(finalPostId))
        .toBe(POST_SUMMARY);

      // The third user has not executed either
      // AI operation, so personal quota is available.
      for (let i = 0; i < 2; i++) {
        const rejectedSummary = await requestSummary(
          thirdUser,
          blockedPostId
        );

        expectQuotaError(rejectedSummary);

        const rejectedAnalysis =
          await sendAnalysis(thirdUser);

        expectQuotaError(rejectedAnalysis);

        expect(mock.callCount()).toBe(2);

        expect(await readGlobalCount(date))
          .toBe(GLOBAL_LIMIT);

        expect(await readPostSummary(blockedPostId))
          .toBeNull();
      }

      expect(
        await readAnalysisCache(thirdUser.userId)
      ).toHaveLength(0);
    });

    expect(mock.pendingCount()).toBe(0);

    expect(process.env.AI_ENABLED)
      .toBe("false");

    expect(usageDate()).toBe(date);
  }, 120000);
});
