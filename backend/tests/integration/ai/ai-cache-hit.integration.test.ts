import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { createRequire } from "node:module";
import { resolve } from "node:path";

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

describe("AI cache hit integration", () => {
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

  type QuotaOperation =
    | "POST_SUMMARY"
    | "HOBBY_ANALYSIS";

  type Reservation = {
    reserved: boolean;
    usageDate?: string;
  };

  type QuotaService = {
    reserve(
      userId: number,
      operation: QuotaOperation
    ): Promise<Reservation>;
  };

  const loadCompiled = createRequire(
    resolve("package.json")
  );

  async function createQuotaService():
    Promise<QuotaService> {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const sourceModule = loadCompiled(
      "./dist/config/data-source.js"
    );

    expect(sourceModule.AppDataSource)
      .toBe(source);

    const quotaModule = loadCompiled(
      "./dist/services/ai-daily-quota.service.js"
    );

    expect(typeof quotaModule.AiDailyQuotaService)
      .toBe("function");

    return new quotaModule.AiDailyQuotaService(
      source
    );
  }

  function normalizeColumnName(value: string) {
    return value
      .replace(/[^a-zA-Z0-9]/g, "")
      .toLowerCase();
  }

  async function readUserCount(
    userId: number,
    operation: QuotaOperation,
    date: string
  ): Promise<number> {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const matches = source.entityMetadatas.filter(
      metadata =>
        /ai.*user.*daily.*usage/i.test(metadata.name) ||
        /ai.*user.*daily.*usage/i.test(metadata.tableName)
    );

    expect(matches).toHaveLength(1);

    const metadata = matches[0]!;

    function findColumn(
      label: string,
      predicate: (name: string) => boolean
    ) {
      const columns = metadata.columns.filter(
        column =>
          predicate(
            normalizeColumnName(column.propertyName)
          ) ||
          predicate(
            normalizeColumnName(column.databaseName)
          )
      );

      if (columns.length !== 1) {
        console.log(
          "User quota metadata:",
          metadata.columns.map(column => ({
            property: column.propertyName,
            database: column.databaseName,
            type: String(column.type)
          }))
        );

        throw new Error(
          "User quota column requires review: " + label
        );
      }

      return safeIdentifier(
        columns[0]!.databaseName
      );
    }

    const userColumn = findColumn(
      "user",
      name => name === "userid"
    );

    const dateColumn = findColumn(
      "date",
      name => [
        "usagedate",
        "date",
        "day",
        "usageday",
        "quotadate"
      ].includes(name)
    );

    const operationColumn = findColumn(
      "operation",
      name => [
        "operation",
        "operationtype",
        "aioperation",
        "feature",
        "type",
        "action",
        "requesttype"
      ].includes(name)
    );

    const countColumn = findColumn(
      "count",
      name =>
        /^(count|usagecount|usedcount|requestcount|totalcount|totalrequests|usedrequests|requestused|requestsused|used|usage|requestusage|requestscount|consumed|consumedcount|totalusage|totalused|usedquota|reservedcount|reservationcount|dailycount|requests|usedcalls|callcount|totalcalls|usageunits|usedunits|totalrequestcount|total)$/.test(name)
    );

    const table = safeIdentifier(
      metadata.tableName
    );

    const rows = await source.query(
      "SELECT " + countColumn +
      " AS used_count FROM " + table +
      " WHERE " + userColumn + " = ?" +
      " AND " + dateColumn + " = ?" +
      " AND " + operationColumn + " = ?",
      [userId, date, operation]
    );

    if (rows.length === 0) {
      return 0;
    }

    expect(rows).toHaveLength(1);

    const count = Number(
      rows[0]?.used_count
    );

    expect(Number.isSafeInteger(count))
      .toBe(true);

    expect(count)
      .toBeGreaterThanOrEqual(0);

    return count;
  }

  async function runConcurrentReservations(
    requests: Array<() => Promise<Reservation>>
  ): Promise<Reservation[]> {
    const settled = await Promise.allSettled(
      requests.map(request =>
        Promise.resolve().then(request)
      )
    );

    const results: Reservation[] = [];
    const failures: unknown[] = [];

    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(result.value);
      } else {
        failures.push(result.reason);
      }
    }

    // Wait for all transactions before reporting failure.
    // No rejected promise may outlive database cleanup.
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        "Concurrent quota reservations failed"
      );
    }

    return results;
  }

  function assertReservationResults(
    results: Reservation[],
    accepted: number,
    rejected: number
  ) {
    expect(results).toHaveLength(
      accepted + rejected
    );

    for (const result of results) {
      expect(typeof result.reserved)
        .toBe("boolean");
    }

    expect(
      results.filter(
        result => result.reserved === true
      )
    ).toHaveLength(accepted);

    expect(
      results.filter(
        result => result.reserved === false
      )
    ).toHaveLength(rejected);
  }

  async function reserveSequentially(
    quota: QuotaService,
    userId: number,
    operation: QuotaOperation,
    count: number
  ) {
    for (let i = 0; i < count; i++) {
      const result = await quota.reserve(
        userId,
        operation
      );

      expect(result.reserved).toBe(true);
    }
  }

  type LockTestMock =
    ReturnType<typeof createAiProviderMock>;

  function deferredSignal() {
    let resolveSignal!: () => void;

    const promise = new Promise<void>(
      resolve => {
        resolveSignal = resolve;
      }
    );

    return {
      promise,
      resolve: resolveSignal
    };
  }

  async function whileProviderIsPending<T>(
    mock: LockTestMock,
    firstRequest: () => Promise<T>,
    duringExecution: () => Promise<void>
  ): Promise<T> {
    const entered = deferredSignal();
    const release = deferredSignal();

    const originalImplementation =
      mock.generate.getMockImplementation();

    if (!originalImplementation) {
      throw new Error(
        "Original mock implementation missing"
      );
    }

    mock.generate.mockImplementationOnce(
      async (...args: unknown[]) => {
        const result =
          await originalImplementation(...args);

        // The coordinator has acquired its locks
        // and reserved quota before reaching here.
        entered.resolve();

        await release.promise;

        return result;
      }
    );

    return withMockAi(mock, async () => {
      let timedOut = false;

      let watchdog:
        ReturnType<typeof setTimeout> | undefined;

      const completed = Promise.allSettled([
        Promise.resolve().then(firstRequest)
      ]);

      const timeout = new Promise<never>(
        (_, reject) => {
          watchdog = setTimeout(() => {
            timedOut = true;

            // Prevent a failed assertion or slow request
            // from leaving the first provider blocked.
            release.resolve();

            reject(
              new Error("AI lock overlap timed out")
            );
          }, 20000);
        }
      );

      try {
        await Promise.race([
          entered.promise,
          timeout,
          completed.then(() => {
            throw new Error(
              "First request completed before provider gate"
            );
          })
        ]);

        expect(mock.callCount()).toBe(1);

        await duringExecution();

        expect(timedOut).toBe(false);

      } finally {
        if (watchdog !== undefined) {
          clearTimeout(watchdog);
        }

        release.resolve();

        // Always finish active requests before
        // restoring the provider and cleaning the DB.
        await completed;
      }

      const results = await completed;

      const first = results[0]!;

      if (first.status === "rejected") {
        throw first.reason;
      }

      return first.value;
    });
  }

  function expectLockConflict(response: {
    status: number;
    body: any;
  }) {
    expectAiError(
      response,
      409,
      "AI_REQUEST_IN_PROGRESS"
    );
  }

  async function expectUsage(
    user: TestUser,
    operation: QuotaOperation,
    date: string,
    count: number
  ) {
    expect(
      await readUserCount(
        user.userId,
        operation,
        date
      )
    ).toBe(count);
  }

  function assertMockFinished(
    mock: LockTestMock,
    expectedCalls: number
  ) {
    expect(mock.callCount())
      .toBe(expectedCalls);

    expect(mock.pendingCount())
      .toBe(0);

    expect(process.env.AI_ENABLED)
      .toBe("false");
  }

  const SECOND_SUMMARY =
    "\uC0C8\uB85C\uC6B4 \uD65C\uB3D9\uC744 \uC644\uB8CC\uD588\uC2B5\uB2C8\uB2E4.";

  const SECOND_ANALYSIS = {
    type: "Healing",
    description: DESCRIPTION
  };

  type PostCacheRow = {
    id: number | string;
    title: string;
    content: string;
    ai_summary: string | null;
    ai_summary_source_hash: string | null;
    ai_summary_cache_hash: string | null;
    ai_summary_model: string | null;
    ai_summary_generated_at: Date | string | null;
    ai_summary_expires_at: Date | string | null;
  };

  async function readPostCache(
    postId: number
  ): Promise<PostCacheRow> {
    await assertSafeDatabase();

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id, title, content, ai_summary, " +
        "ai_summary_source_hash, ai_summary_cache_hash, " +
        "ai_summary_model, ai_summary_generated_at, " +
        "ai_summary_expires_at FROM posts WHERE id = ?",
        [postId]
      ) as PostCacheRow[];

    expect(rows).toHaveLength(1);

    return rows[0]!;
  }

  function expectEmptyPostCache(
    row: PostCacheRow
  ) {
    expect(row.ai_summary).toBeNull();

    expect(row.ai_summary_source_hash)
      .toBeNull();

    expect(row.ai_summary_cache_hash)
      .toBeNull();

    expect(row.ai_summary_model)
      .toBeNull();

    expect(row.ai_summary_generated_at)
      .toBeNull();

    expect(row.ai_summary_expires_at)
      .toBeNull();
  }

  function cacheTimestamp(
    value: Date | string | null
  ): number {
    if (value === null) {
      throw new Error(
        "Expected cache timestamp"
      );
    }

    const timestamp = value instanceof Date
      ? value.getTime()
      : new Date(value).getTime();

    expect(Number.isFinite(timestamp))
      .toBe(true);

    return timestamp;
  }

  function expectGeneratedPostCache(
    row: PostCacheRow,
    summary: string,
    original: PostCacheRow
  ) {
    expect(row.ai_summary)
      .toBe(summary);

    expect(row.ai_summary_source_hash)
      .toMatch(/^[a-f0-9]{64}$/i);

    expect(row.ai_summary_cache_hash)
      .toMatch(/^[a-f0-9]{64}$/i);

    expect(row.ai_summary_model)
      .toBe(TEST_AI_MODEL);

    const generatedAt = cacheTimestamp(
      row.ai_summary_generated_at
    );

    const expiresAt = cacheTimestamp(
      row.ai_summary_expires_at
    );

    expect(expiresAt)
      .toBeGreaterThan(generatedAt);

    expect(String(row.id))
      .toBe(String(original.id));

    expect(row.title)
      .toBe(original.title);

    expect(row.content)
      .toBe(original.content);
  }

  async function expectGeneratedAnalysisCache(
    user: TestUser,
    expectedType: string,
    expectedDescription: string
  ) {
    const rows = await readAnalysisCache(
      user.userId
    );

    expect(rows).toHaveLength(1);

    const values = storedValues(rows[0]);

    expect(values)
      .toContain(expectedType);

    expect(values)
      .toContain(expectedDescription);

    expect(values)
      .toContain(TEST_AI_MODEL);
  }

  type CacheApiResponse = {
    status: number;
    body: any;
  };

  function expectCachedResponse(
    response: CacheApiResponse,
    original: CacheApiResponse
  ) {
    expect(response.status).toBe(200);

    expect(response.body)
      .toEqual(original.body);
  }

  async function seedSummaryCache(
    user: TestUser,
    postId: number
  ) {
    const before = await readPostCache(postId);

    expectEmptyPostCache(before);

    const mock = createSummaryMock(1);

    const response = await withMockAi(
      mock,
      () => requestSummary(user, postId)
    );

    expectSummarySuccess(response);

    assertMockFinished(mock, 1);

    const cached = await readPostCache(postId);

    expectGeneratedPostCache(
      cached,
      POST_SUMMARY,
      before
    );

    return {
      response,
      cached
    };
  }

  async function seedAnalysisCache(
    user: TestUser
  ) {
    expect(
      await readAnalysisCache(user.userId)
    ).toHaveLength(0);

    const mock = createAnalysisMock(1);

    const response = await withMockAi(
      mock,
      () => sendAnalysis(user)
    );

    expectAnalysisSuccess(response);

    assertMockFinished(mock, 1);

    await expectGeneratedAnalysisCache(
      user,
      ANALYSIS_TYPE,
      DESCRIPTION
    );

    const cached =
      await readAnalysisCache(user.userId);

    return {
      response,
      cached
    };
  }

  it("reuses a valid post summary cache for the original requester and other authenticated users", async () => {
    const date = usageDate();

    const owner = await setupUser();
    const reader = await setupUser();

    const hobby = await createHobby(
      "Summary cache hit hobby"
    );

    const postId = await createPublicPost(
      owner,
      Number(hobby.id)
    );

    const seed = await seedSummaryCache(
      owner,
      postId
    );

    expect(await readGlobalCount(date))
      .toBe(1);

    const mock = createAiProviderMock();

    await withMockAi(mock, async () => {
      for (const user of [owner, reader]) {
        for (let i = 0; i < 3; i++) {
          const response =
            await requestSummary(user, postId);

          expectCachedResponse(
            response,
            seed.response
          );

          expect(mock.callCount())
            .toBe(0);

          expect(await readPostCache(postId))
            .toEqual(seed.cached);

          expect(await readGlobalCount(date))
            .toBe(1);

          await expectUsage(
            owner,
            "POST_SUMMARY",
            date,
            1
          );

          await expectUsage(
            reader,
            "POST_SUMMARY",
            date,
            0
          );
        }
      }
    });

    assertMockFinished(mock, 0);

    expect(usageDate()).toBe(date);
  }, 120000);

  it("reuses a valid hobby analysis cache without additional provider calls or quota reservations", async () => {
    const date = usageDate();

    const user = await setupUser();

    const hobby = await createHobby(
      "Analysis cache hit hobby"
    );

    await addUniqueRecord(
      user,
      Number(hobby.id),
      1
    );

    const seed =
      await seedAnalysisCache(user);

    expect(await readGlobalCount(date))
      .toBe(1);

    const mock = createAiProviderMock();

    await withMockAi(mock, async () => {
      for (let i = 0; i < 3; i++) {
        const response =
          await sendAnalysis(user);

        expectCachedResponse(
          response,
          seed.response
        );

        expect(mock.callCount())
          .toBe(0);

        expect(
          await readAnalysisCache(user.userId)
        ).toEqual(seed.cached);

        await expectUsage(
          user,
          "HOBBY_ANALYSIS",
          date,
          1
        );

        expect(await readGlobalCount(date))
          .toBe(1);
      }
    });

    assertMockFinished(mock, 0);

    expect(usageDate()).toBe(date);
  }, 120000);

  it("returns valid cached results even after both personal AI quotas are exhausted", async () => {
    const date = usageDate();

    const user = await setupUser();

    const hobby = await createHobby(
      "Personal quota cache hit hobby"
    );

    const hobbyId = Number(hobby.id);

    const cachedPost =
      await createPublicPost(user, hobbyId);

    const uncachedPost =
      await createPublicPost(user, hobbyId);

    await addUniqueRecord(
      user,
      hobbyId,
      1
    );

    const summarySeed =
      await seedSummaryCache(
        user,
        cachedPost
      );

    const analysisSeed =
      await seedAnalysisCache(user);

    const quota =
      await createQuotaService();

    // One unit has already been used by each
    // of the two cache-seeding requests.
    await reserveSequentially(
      quota,
      user.userId,
      "POST_SUMMARY",
      SUMMARY_LIMIT - 1
    );

    await reserveSequentially(
      quota,
      user.userId,
      "HOBBY_ANALYSIS",
      ANALYSIS_LIMIT - 1
    );

    await expectUsage(
      user,
      "POST_SUMMARY",
      date,
      SUMMARY_LIMIT
    );

    await expectUsage(
      user,
      "HOBBY_ANALYSIS",
      date,
      ANALYSIS_LIMIT
    );

    const expectedGlobal =
      SUMMARY_LIMIT + ANALYSIS_LIMIT;

    expect(await readGlobalCount(date))
      .toBe(expectedGlobal);

    const mock = createAiProviderMock();

    await withMockAi(mock, async () => {
      const summaryHit =
        await requestSummary(
          user,
          cachedPost
        );

      expectCachedResponse(
        summaryHit,
        summarySeed.response
      );

      const analysisHit =
        await sendAnalysis(user);

      expectCachedResponse(
        analysisHit,
        analysisSeed.response
      );

      // A genuinely uncached request must
      // still be subject to the personal limit.
      const blocked =
        await requestSummary(
          user,
          uncachedPost
        );

      expectQuotaError(blocked);

      expectEmptyPostCache(
        await readPostCache(uncachedPost)
      );

      expect(mock.callCount()).toBe(0);
    });

    expect(await readPostCache(cachedPost))
      .toEqual(summarySeed.cached);

    expect(
      await readAnalysisCache(user.userId)
    ).toEqual(analysisSeed.cached);

    await expectUsage(
      user,
      "POST_SUMMARY",
      date,
      SUMMARY_LIMIT
    );

    await expectUsage(
      user,
      "HOBBY_ANALYSIS",
      date,
      ANALYSIS_LIMIT
    );

    expect(await readGlobalCount(date))
      .toBe(expectedGlobal);

    assertMockFinished(mock, 0);

    expect(usageDate()).toBe(date);
  }, 120000);

  it("returns valid cached results when the shared global quota has reached its limit", async () => {
    const date = usageDate();

    const user = await setupUser();
    const reader = await setupUser();

    const hobby = await createHobby(
      "Global quota cache hit hobby"
    );

    const hobbyId = Number(hobby.id);

    const cachedPost =
      await createPublicPost(user, hobbyId);

    const uncachedPost =
      await createPublicPost(reader, hobbyId);

    await addUniqueRecord(
      user,
      hobbyId,
      1
    );

    const summarySeed =
      await seedSummaryCache(
        user,
        cachedPost
      );

    expect(await readGlobalCount(date))
      .toBe(1);

    // Reuse the verified test-only boundary
    // fixture to simulate global usage of 499.
    await prepareGlobalBoundary(date);

    // Initial analysis consumes the final unit.
    const analysisSeed =
      await seedAnalysisCache(user);

    expect(await readGlobalCount(date))
      .toBe(GLOBAL_LIMIT);

    const mock = createAiProviderMock();

    await withMockAi(mock, async () => {
      // A different user can reuse the
      // valid public-post cache without quota.
      const summaryHit =
        await requestSummary(
          reader,
          cachedPost
        );

      expectCachedResponse(
        summaryHit,
        summarySeed.response
      );

      const analysisHit =
        await sendAnalysis(user);

      expectCachedResponse(
        analysisHit,
        analysisSeed.response
      );

      const blocked =
        await requestSummary(
          reader,
          uncachedPost
        );

      expectQuotaError(blocked);

      expectEmptyPostCache(
        await readPostCache(uncachedPost)
      );

      expect(mock.callCount()).toBe(0);
    });

    expect(await readPostCache(cachedPost))
      .toEqual(summarySeed.cached);

    expect(
      await readAnalysisCache(user.userId)
    ).toEqual(analysisSeed.cached);

    await expectUsage(
      user,
      "POST_SUMMARY",
      date,
      1
    );

    await expectUsage(
      user,
      "HOBBY_ANALYSIS",
      date,
      1
    );

    await expectUsage(
      reader,
      "POST_SUMMARY",
      date,
      0
    );

    expect(await readGlobalCount(date))
      .toBe(GLOBAL_LIMIT);

    assertMockFinished(mock, 0);

    expect(usageDate()).toBe(date);
  }, 120000);

  it("returns valid cached results without waiting for active user and post locks", async () => {
    const date = usageDate();

    const user = await setupUser();

    const hobby = await createHobby(
      "Active lock cache hit hobby"
    );

    const hobbyId = Number(hobby.id);

    const cachedPost =
      await createPublicPost(user, hobbyId);

    await addUniqueRecord(
      user,
      hobbyId,
      1
    );

    const summarySeed =
      await seedSummaryCache(
        user,
        cachedPost
      );

    const analysisSeed =
      await seedAnalysisCache(user);

    await assertSafeDatabase();

    const lockModule:
      typeof import("../../../src/services/ai-request-lock.service") =
        loadCompiled(
          "./dist/services/ai-request-lock.service.js"
        );

    const locks =
      new lockModule.AiRequestLockService(
        runtime.getDataSource()
      );

    const userKey =
      lockModule.buildAiUserLockKey(
        user.userId
      );

    const postKey =
      lockModule.buildAiSummaryLockKey(
        cachedPost
      );

    const userLease =
      await locks.tryAcquire(userKey);

    expect(userLease).toBeTruthy();

    if (!userLease) {
      throw new Error("User lease missing");
    }

    const mock = createAiProviderMock();

    try {
      const postLease =
        await locks.tryAcquire(postKey);

      expect(postLease).toBeTruthy();

      if (!postLease) {
        throw new Error("Post lease missing");
      }

      try {
        await withMockAi(mock, async () => {
          const summaryHit =
            await requestSummary(
              user,
              cachedPost
            );

          expectCachedResponse(
            summaryHit,
            summarySeed.response
          );

          const analysisHit =
            await sendAnalysis(user);

          expectCachedResponse(
            analysisHit,
            analysisSeed.response
          );

          expect(mock.callCount()).toBe(0);

          // Cache hits must not release or
          // replace locks acquired by another owner.
          expect(
            await locks.tryAcquire(userKey)
          ).toBeFalsy();

          expect(
            await locks.tryAcquire(postKey)
          ).toBeFalsy();

          expect(await readGlobalCount(date))
            .toBe(2);
        });

      } finally {
        await locks.release(postLease);
      }

    } finally {
      await locks.release(userLease);
    }

    expect(await readPostCache(cachedPost))
      .toEqual(summarySeed.cached);

    expect(
      await readAnalysisCache(user.userId)
    ).toEqual(analysisSeed.cached);

    await expectUsage(
      user,
      "POST_SUMMARY",
      date,
      1
    );

    await expectUsage(
      user,
      "HOBBY_ANALYSIS",
      date,
      1
    );

    expect(await readGlobalCount(date))
      .toBe(2);

    assertMockFinished(mock, 0);

    expect(usageDate()).toBe(date);
  }, 120000);
});
