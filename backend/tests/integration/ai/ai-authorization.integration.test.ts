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

describe("AI authentication and authorization integration", () => {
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

  it("rejects unauthenticated post summary requests", async () => {
    const owner = await setupUser();

    const hobby = await createHobby(
      "Anonymous summary hobby"
    );

    const postId = await createPublicPost(
      owner,
      Number(hobby.id)
    );

    const mock = createAiProviderMock();

    const response = await withMockAi(
      mock,
      () => runtime.createClient().post(
        summaryPath(postId),
        { body: {} }
      )
    );

    expectAiError(response, 401);
    expectNoProviderCall(mock);

    expect(await readPostSummary(postId))
      .toBeNull();
  });

  it("rejects unauthenticated hobby analysis requests", async () => {
    await assertSafeDatabase();

    const mock = createAiProviderMock();

    const response = await withMockAi(
      mock,
      () => runtime.createClient().post(
        "/api/ai/me/hobby-analysis",
        { body: {} }
      )
    );

    expectAiError(response, 401);
    expectNoProviderCall(mock);
  });

  it("rejects invalid access tokens on both AI endpoints", async () => {
    const user = await setupUser();

    const hobby = await createHobby(
      "Invalid token hobby"
    );

    const postId = await createPublicPost(
      user,
      Number(hobby.id)
    );

    const mock = createAiProviderMock();

    await withMockAi(mock, async () => {
      for (const endpoint of [
        summaryPath(postId),
        "/api/ai/me/hobby-analysis"
      ]) {
        const response = await runtime
          .createClient()
          .post(endpoint, {
            accessToken: "invalid.jwt.signature",
            body: {}
          });

        expectAiError(response, 401);
      }
    });

    expectNoProviderCall(mock);

    expect(await readPostSummary(postId))
      .toBeNull();
  });

  it("rejects a structurally valid token with a modified signature", async () => {
    const user = await setupUser();

    const parts = user.token.split(".");

    expect(parts).toHaveLength(3);

    const signature = parts[2]!;

    expect(signature.length).toBeGreaterThan(0);

    parts[2] =
      (signature[0] === "A" ? "B" : "A") +
      signature.slice(1);

    const tampered = parts.join(".");

    const mock = createAiProviderMock();

    const response = await withMockAi(
      mock,
      () => runtime.createClient().post(
        "/api/ai/me/hobby-analysis",
        {
          accessToken: tampered,
          body: {}
        }
      )
    );

    expectAiError(response, 401);
    expectNoProviderCall(mock);
  });

  it("returns not found for a nonexistent post without calling AI", async () => {
    const user = await setupUser();

    await assertSafeDatabase();

    const missingId = 2147483647;

    const rows = await runtime.getDataSource().query(
      "SELECT id FROM posts WHERE id = ?",
      [missingId]
    );

    expect(rows).toHaveLength(0);

    const mock = createAiProviderMock();

    const response = await withMockAi(
      mock,
      () => user.client.post(
        summaryPath(missingId),
        {
          accessToken: user.token,
          body: {}
        }
      )
    );

    expectAiError(
      response,
      404,
      "POST_NOT_FOUND"
    );

    expectNoProviderCall(mock);
  });

  it("rejects malformed and out-of-range post identifiers", async () => {
    const user = await setupUser();

    const mock = createAiProviderMock();

    await withMockAi(mock, async () => {
      for (const id of [
        "0",
        "-1",
        "1.5",
        "abc",
        "2147483648",
        "9007199254740992"
      ]) {
        const response = await user.client.post(
          summaryPath(id),
          {
            accessToken: user.token,
            body: {}
          }
        );

        expectAiError(
          response,
          400,
          "VALIDATION_ERROR"
        );
      }
    });

    expectNoProviderCall(mock);
  });

  it("returns not found for a user without hobby records", async () => {
    const user = await setupUser();

    expect(
      await readAnalysisCache(user.userId)
    ).toHaveLength(0);

    const mock = createAiProviderMock();

    const response = await requestAnalysis(
      user,
      mock
    );

    expectAiError(
      response,
      404,
      "HOBBY_RECORD_NOT_FOUND"
    );

    expectNoProviderCall(mock);

    expect(
      await readAnalysisCache(user.userId)
    ).toHaveLength(0);
  });

  it("does not use another user's records for an empty account", async () => {
    const owner = await setupUser();
    const emptyUser = await setupUser();

    const hobby = await createHobby(
      "Other account hobby"
    );

    await createRecord(
      owner,
      Number(hobby.id),
      {
        content: "OTHER_ACCOUNT_PRIVATE_RECORD"
      }
    );

    const mock = createAiProviderMock();

    const response = await requestAnalysis(
      emptyUser,
      mock
    );

    expectAiError(
      response,
      404,
      "HOBBY_RECORD_NOT_FOUND"
    );

    expectNoProviderCall(mock);

    expect(
      await readAnalysisCache(emptyUser.userId)
    ).toHaveLength(0);
  });

  it("allows an authenticated user to summarize another public post", async () => {
    const owner = await setupUser();
    const reader = await setupUser();

    const hobby = await createHobby(
      "Public summary authorization hobby"
    );

    const postId = await createPublicPost(
      owner,
      Number(hobby.id)
    );

    const mock = createAiProviderMock([
      {
        kind: "success",
        content: POST_SUMMARY,
        finishReason: "stop"
      }
    ]);

    const response = await withMockAi(
      mock,
      () => reader.client.post(
        summaryPath(postId),
        {
          accessToken: reader.token,
          body: {}
        }
      )
    );

    expect(response.status).toBe(200);

    expect(response.body.data).toEqual({
      summary: POST_SUMMARY
    });

    expect(mock.callCount()).toBe(1);
    expect(mock.pendingCount()).toBe(0);

    expect(await readPostSummary(postId))
      .toBe(POST_SUMMARY);

    expect(process.env.AI_ENABLED)
      .toBe("false");
  });

  it("restricts hobby analysis and statistics to the authenticated user", async () => {
    const user = await setupUser();
    const other = await setupUser();

    const ownHobby = await createHobby(
      "Authenticated user hobby"
    );

    const foreignHobby = await createHobby(
      "Foreign user hobby"
    );

    const ownMarker =
      "OWN_RECORD_MARKER_ALPHA";

    const foreignMarker =
      "FOREIGN_RECORD_MARKER_BRAVO";

    await createRecord(
      user,
      Number(ownHobby.id),
      { content: ownMarker }
    );

    await createRecord(
      other,
      Number(foreignHobby.id),
      { content: foreignMarker }
    );

    await createRecord(
      other,
      Number(foreignHobby.id),
      {
        title: "Second foreign activity",
        content: foreignMarker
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
        mostActiveHobby: ownHobby.name,
        thisMonthCount: 1
      }
    });

    const request = assertProviderCall(mock);

    const serialized =
      JSON.stringify(request);

    expect(serialized).toContain(ownMarker);
    expect(serialized).not.toContain(foreignMarker);
    expect(serialized).not.toContain(foreignHobby.name);
    expect(serialized).not.toContain(other.fixture.email);
    expect(serialized).not.toContain(other.fixture.password);

    expect(
      await readAnalysisCache(user.userId)
    ).toHaveLength(1);

    expect(
      await readAnalysisCache(other.userId)
    ).toHaveLength(0);
  });

  it("rejects attempts to override the authenticated analysis user", async () => {
    const user = await setupUser();
    const other = await setupUser();

    const mock = createAiProviderMock();

    const response = await withMockAi(
      mock,
      () => user.client.post(
        "/api/ai/me/hobby-analysis",
        {
          accessToken: user.token,
          body: {
            userId: other.userId
          }
        }
      )
    );

    expectAiError(
      response,
      400,
      "VALIDATION_ERROR"
    );

    expectNoProviderCall(mock);

    expect(
      await readAnalysisCache(user.userId)
    ).toHaveLength(0);

    expect(
      await readAnalysisCache(other.userId)
    ).toHaveLength(0);
  });
});
