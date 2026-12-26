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

describe("AI hobby analysis API integration", () => {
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

  it("returns a successful authenticated hobby analysis", async () => {
    const user = await setupUser();

    const hobby = await createHobby(
      "AI analysis hobby"
    );

    await createRecord(
      user,
      Number(hobby.id)
    );

    const mock = successMock();

    expect(mock.callCount()).toBe(0);

    const response = await requestAnalysis(
      user,
      mock
    );

    expect(response.status).toBe(200);

    expect(response.body.message).toBe(
      "\u0041\u0049 \uCDE8\uBBF8 \uC720\uD615 \uBD84\uC11D \uC131\uACF5"
    );

    expect(response.body.data).toEqual({
      type: ANALYSIS_TYPE,
      description: DESCRIPTION,
      sampledRecordCount: 1,
      stats: {
        totalRecords: 1,
        mostActiveHobby: hobby.name,
        thisMonthCount: 1
      }
    });

    assertProviderCall(mock);
  });

  it("persists the analysis and returns accurate hobby statistics", async () => {
    const user = await setupUser();

    const primary = await createHobby(
      "Primary analysis hobby"
    );

    const secondary = await createHobby(
      "Secondary analysis hobby"
    );

    await createRecord(
      user,
      Number(primary.id),
      { title: "Primary activity one" }
    );

    await createRecord(
      user,
      Number(primary.id),
      { title: "Primary activity two" }
    );

    await createRecord(
      user,
      Number(secondary.id),
      { title: "Secondary activity one" }
    );

    expect(
      await readAnalysisCache(user.userId)
    ).toHaveLength(0);

    const mock = successMock();

    const response = await requestAnalysis(
      user,
      mock
    );

    expect(response.status).toBe(200);

    expect(response.body.data).toEqual({
      type: ANALYSIS_TYPE,
      description: DESCRIPTION,
      sampledRecordCount: 3,
      stats: {
        totalRecords: 3,
        mostActiveHobby: primary.name,
        thisMonthCount: 3
      }
    });

    const rows = await readAnalysisCache(
      user.userId
    );

    expect(rows).toHaveLength(1);

    const stored = storedValues(rows[0]);

    expect(stored).toContain(ANALYSIS_TYPE);
    expect(stored).toContain(DESCRIPTION);
    expect(stored).toContain(TEST_AI_MODEL);

    assertProviderCall(mock);
  });

  it("masks private record data and keeps credentials out of the response", async () => {
    const user = await setupUser();

    const hobby = await createHobby(
      "Private analysis hobby"
    );

    const privateEmail =
      "private-analysis-fixture@example.com";

    const privatePhone =
      "010-2345-6789";

    const originalContent =
      "Completed activity. Contact " +
      privateEmail + " or " + privatePhone;

    await createRecord(
      user,
      Number(hobby.id),
      {
        title: "Private activity record",
        content: originalContent
      }
    );

    const mock = successMock();

    const response = await requestAnalysis(
      user,
      mock
    );

    expect(response.status).toBe(200);

    expect(response.body.data).toEqual({
      type: ANALYSIS_TYPE,
      description: DESCRIPTION,
      sampledRecordCount: 1,
      stats: {
        totalRecords: 1,
        mostActiveHobby: hobby.name,
        thisMonthCount: 1
      }
    });

    const request = assertProviderCall(mock);

    const serializedRequest =
      JSON.stringify(request);

    const serializedResponse =
      JSON.stringify(response.body);

    for (const secret of [
      privateEmail,
      privatePhone,
      user.fixture.email,
      user.fixture.password,
      user.token
    ]) {
      expect(serializedRequest)
        .not.toContain(secret);

      expect(serializedResponse)
        .not.toContain(secret);
    }

    expect(serializedResponse).not.toMatch(
      /"(?:email|password|passwordHash|refreshToken|accessToken|apiKey)"\s*:/i
    );

    await assertSafeDatabase();

    const records = await runtime
      .getDataSource()
      .query(
        "SELECT title, content FROM hobby_records " +
        "WHERE user_id = ?",
        [user.userId]
      );

    expect(records).toHaveLength(1);

    expect(records[0]?.title)
      .toBe("Private activity record");

    expect(records[0]?.content)
      .toBe(originalContent);

    const cached = await readAnalysisCache(
      user.userId
    );

    expect(cached).toHaveLength(1);

    expect(storedValues(cached[0]))
      .toContain(DESCRIPTION);
  });
});
