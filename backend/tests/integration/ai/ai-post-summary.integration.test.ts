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

const SUMMARY =
  "\uCDE8\uBBF8 \uD65C\uB3D9\uC744 \uAE30\uB85D\uD588\uC2B5\uB2C8\uB2E4.";

type SummaryRow = {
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

describe("AI post summary API integration", () => {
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

  async function setupPost(
    content = "An activity was completed successfully."
  ) {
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

    const repository = runtime
      .getDataSource()
      .getRepository<Hobby>("Hobby");

    const hobby = await repository.save(
      repository.create({
        name: "AI summary integration hobby",
        description: null
      })
    );

    const title = "AI summary integration post";

    const created = await client.post(
      "/api/posts",
      {
        accessToken: token,
        idempotencyKey: randomUUID(),
        body: {
          hobbyId: Number(hobby.id),
          title,
          content
        }
      }
    );

    expect(created.status).toBe(201);

    const id = Number(created.body.data.id);

    expect(Number.isSafeInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);

    return {
      id,
      token,
      title,
      content,
      fixture,
      client
    };
  }

  async function readSummary(
    id: number
  ): Promise<SummaryRow> {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      "SELECT id, title, content, ai_summary, " +
      "ai_summary_source_hash, ai_summary_cache_hash, " +
      "ai_summary_model, ai_summary_generated_at, " +
      "ai_summary_expires_at FROM posts WHERE id = ?",
      [id]
    ) as SummaryRow[];

    expect(rows).toHaveLength(1);

    return rows[0]!;
  }

  function successMock() {
    return createAiProviderMock([
      {
        kind: "success",
        content: SUMMARY,
        finishReason: "stop"
      }
    ]);
  }

  it("returns a successful authenticated post summary", async () => {
    const post = await setupPost();
    const mock = successMock();

    expect(mock.callCount()).toBe(0);
    expect(mock.pendingCount()).toBe(1);

    const response = await withMockAi(
      mock,
      () => post.client.post(
        "/api/ai/posts/" + post.id + "/summary",
        {
          accessToken: post.token,
          body: {}
        }
      )
    );

    expect(response.status).toBe(200);

    expect(response.body.message).toBe(
      "\u0041\u0049 \uAC8C\uC2DC\uAE00 \uC694\uC57D \uC131\uACF5"
    );

    expect(response.body.data).toEqual({
      summary: SUMMARY
    });

    expect(mock.callCount()).toBe(1);
    expect(mock.pendingCount()).toBe(0);

    const request = mock.generate.mock.calls[0]?.[0];

    expect(request).toEqual(
      expect.objectContaining({
        operation: "POST_SUMMARY",
        responseFormat: "text"
      })
    );

    expect(process.env.AI_ENABLED).toBe("false");
  });

  it("persists the generated summary and cache metadata", async () => {
    const post = await setupPost();
    const mock = successMock();

    const before = await readSummary(post.id);

    expect(before.ai_summary).toBeNull();
    expect(before.ai_summary_source_hash).toBeNull();
    expect(before.ai_summary_cache_hash).toBeNull();
    expect(before.ai_summary_model).toBeNull();
    expect(before.ai_summary_generated_at).toBeNull();
    expect(before.ai_summary_expires_at).toBeNull();

    const response = await withMockAi(
      mock,
      () => post.client.post(
        "/api/ai/posts/" + post.id + "/summary",
        {
          accessToken: post.token,
          body: {}
        }
      )
    );

    expect(response.status).toBe(200);
    expect(response.body.data.summary).toBe(SUMMARY);

    const after = await readSummary(post.id);

    expect(after.ai_summary).toBe(SUMMARY);

    expect(after.ai_summary_source_hash)
      .toMatch(/^[a-f0-9]{64}$/i);

    expect(after.ai_summary_cache_hash)
      .toMatch(/^[a-f0-9]{64}$/i);

    expect(after.ai_summary_model)
      .toBe(TEST_AI_MODEL);

    expect(after.ai_summary_generated_at)
      .not.toBeNull();

    expect(after.ai_summary_expires_at)
      .not.toBeNull();

    expect(after.title).toBe(before.title);
    expect(after.content).toBe(before.content);

    const detail = await post.client.get(
      "/api/posts/" + post.id,
      {
        accessToken: post.token
      }
    );

    expect(detail.status).toBe(200);

    expect(detail.body.data.aiSummary)
      .toBe(SUMMARY);

    expect(mock.callCount()).toBe(1);
    expect(mock.pendingCount()).toBe(0);
  });

  it("keeps private data out of the provider prompt and API response", async () => {
    const privateEmail =
      "private-summary-fixture@example.com";

    const privatePhone =
      "010-2345-6789";

    const post = await setupPost(
      "Activity completed. Contact " +
      privateEmail + " or " + privatePhone
    );

    const mock = successMock();

    const response = await withMockAi(
      mock,
      () => post.client.post(
        "/api/ai/posts/" + post.id + "/summary",
        {
          accessToken: post.token,
          body: {}
        }
      )
    );

    expect(response.status).toBe(200);

    expect(response.body.data).toEqual({
      summary: SUMMARY
    });

    expect(mock.callCount()).toBe(1);

    const request = mock.generate.mock.calls[0]?.[0];

    expect(request).toEqual(
      expect.objectContaining({
        operation: "POST_SUMMARY",
        systemPrompt: expect.any(String),
        userPrompt: expect.any(String)
      })
    );

    const serializedRequest = JSON.stringify(request);

    expect(serializedRequest).not.toContain(privateEmail);
    expect(serializedRequest).not.toContain(privatePhone);
    expect(serializedRequest).not.toContain(post.fixture.email);
    expect(serializedRequest).not.toContain(post.fixture.password);
    expect(serializedRequest).not.toContain(post.token);

    const serializedResponse = JSON.stringify(response.body);

    expect(serializedResponse).not.toContain(privateEmail);
    expect(serializedResponse).not.toContain(privatePhone);
    expect(serializedResponse).not.toContain(post.fixture.email);
    expect(serializedResponse).not.toContain(post.fixture.password);
    expect(serializedResponse).not.toContain(post.token);

    expect(serializedResponse).not.toMatch(
      /"(?:email|password|passwordHash|refreshToken|accessToken|apiKey)"\s*:/i
    );

    const stored = await readSummary(post.id);

    expect(stored.ai_summary).toBe(SUMMARY);
    expect(stored.content).toBe(post.content);

    expect(mock.pendingCount()).toBe(0);
    expect(process.env.AI_ENABLED).toBe("false");
  });
});
