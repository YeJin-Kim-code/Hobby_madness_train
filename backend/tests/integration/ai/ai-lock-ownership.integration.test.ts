import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { vi } from "vitest";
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

describe("AI lock ownership and release failure integration", () => {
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

  async function createLockRuntime() {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const sourceModule = loadCompiled(
      "./dist/config/data-source.js"
    );

    expect(sourceModule.AppDataSource)
      .toBe(source);

    const lockModule:
      typeof import("../../../src/services/ai-request-lock.service") =
        loadCompiled(
          "./dist/services/ai-request-lock.service.js"
        );

    const policyModule:
      typeof import("../../../src/config/ai-execution-policy.config") =
        loadCompiled(
          "./dist/config/ai-execution-policy.config.js"
        );

    expect(
      policyModule.AI_REQUEST_LOCK_POLICY
        .leaseDurationMs
    ).toBe(120000);

    return {
      service:
        new lockModule.AiRequestLockService(source),

      userKey:
        lockModule.buildAiUserLockKey,

      postKey:
        lockModule.buildAiSummaryLockKey
    };
  }

  async function lockMetadata() {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const matches = source.entityMetadatas.filter(
      metadata =>
        /ai.*request.*lock/i.test(metadata.name) ||
        /ai.*request.*lock/i.test(metadata.tableName)
    );

    expect(matches).toHaveLength(1);

    const metadata = matches[0]!;

    function findColumn(
      label: string,
      names: string[]
    ) {
      const columns = metadata.columns.filter(
        column =>
          [
            normalizeColumnName(column.propertyName),
            normalizeColumnName(column.databaseName)
          ].some(name => names.includes(name))
      );

      if (columns.length !== 1) {
        console.log(
          "AI request lock columns:",
          metadata.columns.map(column => ({
            property: column.propertyName,
            database: column.databaseName,
            type: String(column.type)
          }))
        );

        throw new Error(
          "Lock column requires review: " + label
        );
      }

      return safeIdentifier(
        columns[0]!.databaseName
      );
    }

    return {
      table:
        safeIdentifier(metadata.tableName),

      keyColumn:
        findColumn(
          "key",
          [
            "key",
            "lockkey",
            "requestkey",
            "resourcekey",
            "targetkey"
          ]
        ),

      expiryColumn:
        findColumn(
          "expiry",
          [
            "expiresat",
            "expireat",
            "leaseexpiresat",
            "leaseexpireat",
            "leaseexpiration",
            "leaseexpirationat",
            "leaseuntil",
            "lockeduntil",
            "lockexpiresat",
            "expirationat",
            "validuntil"
          ]
        )
    };
  }

  async function readLockRows(key: string) {
    await assertSafeDatabase();

    const metadata = await lockMetadata();

    return runtime.getDataSource().query(
      "SELECT *, " +
      metadata.expiryColumn + " AS test_expiry " +
      "FROM " + metadata.table +
      " WHERE " + metadata.keyColumn + " = ?",
      [key]
    );
  }

  async function requireLockRow(key: string) {
    const rows = await readLockRows(key);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.test_expiry).toBeDefined();

    return rows[0]!;
  }

  function expiryTime(row: {
    test_expiry: Date | string;
  }): number {
    const value = row.test_expiry;

    const timestamp = value instanceof Date
      ? value.getTime()
      : new Date(value).getTime();

    expect(Number.isFinite(timestamp))
      .toBe(true);

    return timestamp;
  }

  async function expireLock(key: string) {
    await assertSafeDatabase();

    if (
      process.env.NODE_ENV !== "test" ||
      process.env.DB_HOST !== "127.0.0.1" ||
      process.env.DB_DATABASE !== "hobbystamp_test" ||
      process.env.DB_USERNAME !== "hobbystamp_test_user"
    ) {
      throw new Error(
        "Unsafe lock expiration fixture environment"
      );
    }

    const metadata = await lockMetadata();

    const before = await requireLockRow(key);

    const result = await runtime
      .getDataSource()
      .query(
        "UPDATE " + metadata.table +
        " SET " + metadata.expiryColumn +
        " = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY)" +
        " WHERE " + metadata.keyColumn + " = ?",
        [key]
      );

    expect(Number(result.affectedRows)).toBe(1);

    const after = await requireLockRow(key);

    expect(expiryTime(after))
      .toBeLessThan(expiryTime(before));

    return after;
  }

  const INJECTED_RELEASE_ERROR =
    "ST771_INJECTED_LOCK_RELEASE_FAILURE";

  type LockRuntime =
    Awaited<ReturnType<typeof createLockRuntime>>;

  async function withReleaseFailure<T>(
    execute: () => Promise<T>
  ): Promise<T> {
    await assertSafeDatabase();

    if (
      process.env.NODE_ENV !== "test" ||
      process.env.DB_HOST !== "127.0.0.1" ||
      process.env.DB_DATABASE !== "hobbystamp_test" ||
      process.env.DB_USERNAME !== "hobbystamp_test_user"
    ) {
      throw new Error(
        "Unsafe lock failure injection environment"
      );
    }

    const lockModule:
      typeof import("../../../src/services/ai-request-lock.service") =
        loadCompiled(
          "./dist/services/ai-request-lock.service.js"
        );

    const prototype =
      lockModule.AiRequestLockService.prototype;

    const releaseSpy = vi.spyOn(
      prototype,
      "release"
    );

    // The coordinator releases leases in reverse order.
    // Fail the first release (post lock), allowing
    // subsequent releases to call the real method.
    releaseSpy.mockRejectedValueOnce(
      new Error(INJECTED_RELEASE_ERROR)
    );

    try {
      const result = await execute();

      // Both post and user cleanup must be attempted.
      expect(releaseSpy)
        .toHaveBeenCalledTimes(2);

      return result;

    } finally {
      releaseSpy.mockRestore();
    }
  }

  async function expectPartialCleanup(
    locks: LockRuntime,
    userKey: string,
    postKey: string
  ) {
    // The injected post-lock release failed.
    expect(
      await readLockRows(postKey)
    ).toHaveLength(1);

    expect(
      await locks.service.tryAcquire(postKey)
    ).toBeFalsy();

    // The remaining user-lock release must have
    // executed successfully despite the first error.
    const recoveredUserLease =
      await locks.service.tryAcquire(userKey);

    expect(recoveredUserLease).toBeTruthy();

    if (!recoveredUserLease) {
      throw new Error(
        "User lock was not cleaned up"
      );
    }

    await locks.service.release(
      recoveredUserLease
    );
  }

  it("allows the current lease owner to release and reacquire its lock", async () => {
    const user = await setupUser();

    const locks = await createLockRuntime();

    const key = locks.userKey(user.userId);

    const first =
      await locks.service.tryAcquire(key);

    expect(first).toBeTruthy();

    if (!first) {
      throw new Error("Initial lease missing");
    }

    expect(await requireLockRow(key))
      .toBeDefined();

    expect(
      await locks.service.tryAcquire(key)
    ).toBeFalsy();

    await locks.service.release(first);

    const second =
      await locks.service.tryAcquire(key);

    expect(second).toBeTruthy();

    if (!second) {
      throw new Error("Replacement lease missing");
    }

    try {
      expect(second).not.toEqual(first);

      expect(
        await locks.service.tryAcquire(key)
      ).toBeFalsy();

    } finally {
      await locks.service.release(second);
    }

    expect(await readGlobalCount(usageDate()))
      .toBe(0);
  }, 120000);

  it("prevents an expired previous owner from releasing a replacement lease", async () => {
    const user = await setupUser();

    const locks = await createLockRuntime();

    const key = locks.userKey(user.userId);

    const oldLease =
      await locks.service.tryAcquire(key);

    expect(oldLease).toBeTruthy();

    if (!oldLease) {
      throw new Error("Old lease missing");
    }

    await expireLock(key);

    const newLease =
      await locks.service.tryAcquire(key);

    expect(newLease).toBeTruthy();

    if (!newLease) {
      throw new Error("New lease missing");
    }

    try {
      expect(newLease)
        .not.toEqual(oldLease);

      const before =
        await requireLockRow(key);

      // Simulate the old worker finishing late.
      for (let i = 0; i < 3; i++) {
        await locks.service.release(oldLease);

        const after =
          await requireLockRow(key);

        expect(after).toEqual(before);

        expect(
          await locks.service.tryAcquire(key)
        ).toBeFalsy();
      }

    } finally {
      await locks.service.release(newLease);
    }

    const recovered =
      await locks.service.tryAcquire(key);

    expect(recovered).toBeTruthy();

    if (recovered) {
      await locks.service.release(recovered);
    }

    expect(await readGlobalCount(usageDate()))
      .toBe(0);
  }, 120000);

  it("protects a new lease from duplicate releases of an already released owner", async () => {
    const user = await setupUser();

    const locks = await createLockRuntime();

    const key = locks.userKey(user.userId);

    const previous =
      await locks.service.tryAcquire(key);

    expect(previous).toBeTruthy();

    if (!previous) {
      throw new Error("Previous lease missing");
    }

    await locks.service.release(previous);

    const current =
      await locks.service.tryAcquire(key);

    expect(current).toBeTruthy();

    if (!current) {
      throw new Error("Current lease missing");
    }

    try {
      expect(current)
        .not.toEqual(previous);

      const before =
        await requireLockRow(key);

      for (let i = 0; i < 3; i++) {
        await locks.service.release(previous);

        expect(await requireLockRow(key))
          .toEqual(before);

        expect(
          await locks.service.tryAcquire(key)
        ).toBeFalsy();
      }

    } finally {
      await locks.service.release(current);
    }

    expect(await readGlobalCount(usageDate()))
      .toBe(0);
  }, 120000);

  it("returns a controlled cleanup error after successful AI execution and continues releasing other locks", async () => {
    const date = usageDate();

    const user = await setupUser();

    const hobby = await createHobby(
      "Successful AI cleanup failure hobby"
    );

    const postId = await createPublicPost(
      user,
      Number(hobby.id)
    );

    const locks = await createLockRuntime();

    const userKey =
      locks.userKey(user.userId);

    const postKey =
      locks.postKey(postId);

    const mock = createSummaryMock(1);

    expect(await readPostSummary(postId))
      .toBeNull();

    const response = await withMockAi(
      mock,
      () => withReleaseFailure(
        () => requestSummary(user, postId)
      )
    );

    expectAiError(
      response,
      503,
      "AI_LOCK_CLEANUP_FAILED"
    );

    expect(JSON.stringify(response.body))
      .not.toContain(INJECTED_RELEASE_ERROR);

    assertMockFinished(mock, 1);

    // The provider completed and the result was
    // saved before the cleanup failure occurred.
    expect(await readPostSummary(postId))
      .toBe(POST_SUMMARY);

    await expectUsage(
      user,
      "POST_SUMMARY",
      date,
      1
    );

    expect(await readGlobalCount(date))
      .toBe(1);

    await expectPartialCleanup(
      locks,
      userKey,
      postKey
    );

    expect(usageDate()).toBe(date);
  }, 120000);

  it("preserves the original provider error when AI execution and lock cleanup both fail", async () => {
    const date = usageDate();

    const user = await setupUser();

    const hobby = await createHobby(
      "Provider and cleanup failure hobby"
    );

    const postId = await createPublicPost(
      user,
      Number(hobby.id)
    );

    const locks = await createLockRuntime();

    const userKey =
      locks.userKey(user.userId);

    const postKey =
      locks.postKey(postId);

    const errorModule:
      typeof import("../../../src/services/ai-provider.error") =
        loadCompiled(
          "./dist/services/ai-provider.error.js"
        );

    const mock = createAiProviderMock();

    mock.generate.mockRejectedValueOnce(
      new errorModule.AiProviderError(
        "AI_TIMEOUT"
      )
    );

    const response = await withMockAi(
      mock,
      () => withReleaseFailure(
        () => requestSummary(user, postId)
      )
    );

    // The cleanup failure must not overwrite
    // the original provider execution error.
    expectAiError(
      response,
      504,
      "AI_TIMEOUT"
    );

    expect(JSON.stringify(response.body))
      .not.toContain(INJECTED_RELEASE_ERROR);

    assertMockFinished(mock, 1);

    expect(await readPostSummary(postId))
      .toBeNull();

    // The quota was reserved before the provider
    // failed. This attempt remains accounted for.
    await expectUsage(
      user,
      "POST_SUMMARY",
      date,
      1
    );

    expect(await readGlobalCount(date))
      .toBe(1);

    await expectPartialCleanup(
      locks,
      userKey,
      postKey
    );

    expect(usageDate()).toBe(date);
  }, 120000);
});
