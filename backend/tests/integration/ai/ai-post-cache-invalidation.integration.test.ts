import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";

import { useRealTestApplication } from "../../helpers/real-app.helper";
import { withMockAi } from "../../helpers/real-ai.helper";
import { createAiProviderMock } from "../../helpers/ai-fault.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

describe("Post AI summary cache invalidation integration", () => {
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

  async function verifyChangedPost(
    changeTitle: boolean,
    changeContent: boolean
  ) {
    const owner = await loginUser();
    const hobbyId = await createHobby();
    const postId = await createPost(owner, hobbyId);

    const mock = createAiProviderMock([
      success(FIRST_SUMMARY),
      success(SECOND_SUMMARY)
    ]);

    await withMockAi(mock, async () => {
      expectSummary(
        await requestSummary(owner, postId),
        FIRST_SUMMARY
      );

      const before = await readCache(postId);

      await expectValidCache(before, FIRST_SUMMARY);

      expectSummary(
        await requestSummary(owner, postId),
        FIRST_SUMMARY
      );

      expect(mock.callCount()).toBe(1);

      const title = changeTitle
        ? "Updated activity title"
        : ORIGINAL_TITLE;

      const content = changeContent
        ? "Updated hobby activity content."
        : ORIGINAL_CONTENT;

      const updated = await updatePost(
        owner,
        postId,
        hobbyId,
        title,
        content
      );

      expect([200, 204], JSON.stringify(updated.body)).toContain(updated.status);

      const edited = await readCache(postId);

      expect(edited.title).toBe(title);
      expect(edited.content).toBe(content);
      expect(mock.callCount()).toBe(1);

      expectSummary(
        await requestSummary(owner, postId),
        SECOND_SUMMARY
      );

      expect(mock.callCount()).toBe(2);

      const regenerated = await readCache(postId);

      await expectValidCache(
        regenerated,
        SECOND_SUMMARY
      );

      expect(regenerated.source_hash)
        .not.toBe(before.source_hash);

      expect(regenerated.cache_hash)
        .not.toBe(before.cache_hash);

      expect(regenerated.title).toBe(title);
      expect(regenerated.content).toBe(content);
      expect(regenerated.model).toBe(before.model);

      expectSummary(
        await requestSummary(owner, postId),
        SECOND_SUMMARY
      );

      expect(mock.callCount()).toBe(2);
      expect(mock.pendingCount()).toBe(0);

      expect(await readCache(postId))
        .toEqual(regenerated);
    });
  }

  it("invalidates cache when post title changes", async () => {
    await verifyChangedPost(true, false);
  });

  it("invalidates cache when post content changes", async () => {
    await verifyChangedPost(false, true);
  });

  it("invalidates cache after combined title and content changes", async () => {
    await verifyChangedPost(true, true);
  });

  it("preserves independent post cache when another post changes", async () => {
    const owner = await loginUser();
    const hobbyId = await createHobby();

    const firstId = await createPost(owner, hobbyId);
    const secondId = await createPost(owner, hobbyId);

    expect(firstId).not.toBe(secondId);

    const mock = createAiProviderMock([
      success(FIRST_SUMMARY),
      success(FIRST_SUMMARY),
      success(SECOND_SUMMARY)
    ]);

    await withMockAi(mock, async () => {
      expectSummary(
        await requestSummary(owner, firstId),
        FIRST_SUMMARY
      );

      expectSummary(
        await requestSummary(owner, secondId),
        FIRST_SUMMARY
      );

      const firstBefore = await readCache(firstId);
      const secondBefore = await readCache(secondId);

      await expectValidCache(firstBefore, FIRST_SUMMARY);
      await expectValidCache(secondBefore, FIRST_SUMMARY);

      const updated = await updatePost(
        owner,
        firstId,
        hobbyId,
        "Changed independent post",
        "Changed independent content."
      );

      expect([200, 204], JSON.stringify(updated.body)).toContain(updated.status);

      expectSummary(
        await requestSummary(owner, secondId),
        FIRST_SUMMARY
      );

      expect(mock.callCount()).toBe(2);

      expect(await readCache(secondId))
        .toEqual(secondBefore);

      expectSummary(
        await requestSummary(owner, firstId),
        SECOND_SUMMARY
      );

      const regenerated = await readCache(firstId);

      await expectValidCache(
        regenerated,
        SECOND_SUMMARY
      );

      expect(regenerated.source_hash)
        .not.toBe(firstBefore.source_hash);

      expect(regenerated.cache_hash)
        .not.toBe(firstBefore.cache_hash);

      expect(await readCache(secondId))
        .toEqual(secondBefore);

      expect(mock.callCount()).toBe(3);
      expect(mock.pendingCount()).toBe(0);
    });
  });

  it("preserves post source and cache after unauthorized update", async () => {
    const owner = await loginUser();
    const other = await loginUser();

    const hobbyId = await createHobby();
    const postId = await createPost(owner, hobbyId);

    const mock = createAiProviderMock([
      success(FIRST_SUMMARY)
    ]);

    await withMockAi(mock, async () => {
      expectSummary(
        await requestSummary(owner, postId),
        FIRST_SUMMARY
      );

      const before = await readCache(postId);

      await expectValidCache(before, FIRST_SUMMARY);

      const forbidden = await updatePost(
        other,
        postId,
        hobbyId,
        "Unauthorized title",
        "Unauthorized content."
      );

      expect([403, 404], JSON.stringify(forbidden.body)).toContain(forbidden.status);

      expect(await readCache(postId)).toEqual(before);

      expectSummary(
        await requestSummary(owner, postId),
        FIRST_SUMMARY
      );

      expect(mock.callCount()).toBe(1);
      expect(mock.pendingCount()).toBe(0);

      expect(await readCache(postId)).toEqual(before);
    });
  });
});