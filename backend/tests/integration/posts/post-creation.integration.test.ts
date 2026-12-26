import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { randomUUID } from "node:crypto";
import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Hobby } from "../../../src/entities/hobby.entity";

describe("Post creation and detail retrieval", () => {
  const runtime = useRealTestApplication();

  const expected = [
    {
      name: "\uB4F1\uC0B0",
      description: "\uC0B0\uC744 \uC624\uB974\uBA70 \uCCB4\uB825\uACFC \uC131\uCDE8\uAC10\uC744 \uC313\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uB3C5\uC11C",
      description: "\uCC45\uC744 \uC77D\uACE0 \uC0DD\uAC01\uC744 \uAE30\uB85D\uD558\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uC6B4\uB3D9",
      description: "\uBAB8\uC744 \uC6C0\uC9C1\uC774\uBA70 \uAC74\uAC15\uC744 \uAD00\uB9AC\uD558\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uADF8\uB9BC",
      description: "\uADF8\uB9BC\uC744 \uADF8\uB9AC\uBA70 \uAC10\uC815\uACFC \uC544\uC774\uB514\uC5B4\uB97C \uD45C\uD604\uD558\uB294 \uCDE8\uBBF8"
    },
    {
      name: "\uC694\uB9AC",
      description: "\uC74C\uC2DD\uC744 \uB9CC\uB4E4\uBA70 \uC990\uAC70\uC6C0\uACFC \uC131\uCDE8\uAC10\uC744 \uB290\uB07C\uB294 \uCDE8\uBBF8"
    }
  ];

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

  function repository() {
    return runtime.getDataSource()
      .getRepository<Hobby>("Hobby");
  }

  async function seed() {
    await assertSafeDatabase();

    const load = createRequire(
      resolve("package.json")
    );

    const sourceModule = load(
      "./dist/config/data-source.js"
    );

    expect(sourceModule.AppDataSource)
      .toBe(runtime.getDataSource());

    const seedModule = load(
      "./dist/seeds/hobby.seed.js"
    );

    expect(typeof seedModule.seedHobbies)
      .toBe("function");

    await seedModule.seedHobbies();
  }

  async function readAll() {
    return repository().find({
      order: { id: "ASC" }
    });
  }

  async function createHobby(
    name: string,
    description: string | null
  ) {
    await assertSafeDatabase();

    const repo = repository();

    return repo.save(
      repo.create({ name, description })
    );
  }

  async function loginUser() {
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

    return extractAccessToken(login);
  }


  type RecordRow = {
    id: number | string;
    user_id: number | string;
    hobby_id: number | string;
    title: string;
    content: string;
    activityDate: string;
    goalAchieved: number | string | boolean;
  };

  function recordPayload(
    hobbyId: number | string,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      hobbyId: Number(hobbyId),
      title: "Integration activity record",
      content: "Activity completed successfully",
      activityDate: "2026-12-01",
      goalAchieved: false,
      ...overrides
    };
  }

  async function readRecords(): Promise<RecordRow[]> {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const metadata = source.getMetadata("HobbyRecord");

    const dateColumn = metadata.columns.find(
      column => column.propertyName === "activityDate"
    );

    const goalColumn = metadata.columns.find(
      column => column.propertyName === "goalAchieved"
    );

    if (!dateColumn || !goalColumn) {
      throw new Error("Record column metadata missing");
    }

    const dateName = dateColumn.databaseName;
    const goalName = goalColumn.databaseName;

    if (
      !/^[A-Za-z0-9_]+$/.test(dateName) ||
      !/^[A-Za-z0-9_]+$/.test(goalName)
    ) {
      throw new Error("Unsafe column name");
    }

    return source.query(
      "SELECT id, user_id, hobby_id, title, content, " +
      "DATE_FORMAT(" + dateName +
      ", '%Y-%m-%d') AS activityDate, " +
      goalName + " AS goalAchieved " +
      "FROM hobby_records ORDER BY id ASC"
    );
  }

  async function countStamps(): Promise<number> {
    await assertSafeDatabase();

    const rows = await runtime.getDataSource().query(
      "SELECT COUNT(*) AS total FROM stamps"
    );

    return Number(rows[0].total);
  }

  async function submitRecord(
    body: Record<string, unknown>,
    accessToken?: string
  ) {
    return runtime.createClient().post(
      "/api/hobby-records",
      {
        body,
        idempotencyKey: randomUUID(),
        ...(accessToken ? { accessToken } : {})
      }
    );
  }

  async function createRecord(
    token: string,
    body: Record<string, unknown>
  ) {
    const response = await submitRecord(body, token);

    expect(response.status).toBe(201);

    expect(response.body.data).toBeDefined();

    return response.body.data;
  }

  async function expectNoRecords() {
    expect(await readRecords()).toEqual([]);

    expect(await countStamps()).toBe(0);
  }


  type PostRow = {
    id: number | string;
    user_id: number | string;
    hobby_id: number | string;
    title: string;
    content: string;
    ai_summary: string | null;
  };

  type RetrievedPost = {
    id: number | string;
    title: string;
    content: string;
    aiSummary: string | null;
    createdAt: string;
    updatedAt: string;
    commentCount: number;
    user: {
      id: number | string;
      nickname: string;
    };
    hobby: {
      id: number | string;
      name: string;
    };
  };

  function postPayload(
    hobbyId: number | string,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      hobbyId: Number(hobbyId),
      title: "Integration test post",
      content: "Community post integration content",
      ...overrides
    };
  }

  async function readPosts(): Promise<PostRow[]> {
    await assertSafeDatabase();

    return await runtime.getDataSource().query(
      "SELECT id, user_id, hobby_id, title, content, ai_summary " +
      "FROM posts ORDER BY id ASC"
    ) as PostRow[];
  }

  async function submitPost(
    body: Record<string, unknown>,
    token?: string,
    key = randomUUID()
  ) {
    return runtime.createClient().post(
      "/api/posts",
      {
        body,
        idempotencyKey: key,
        ...(token ? { accessToken: token } : {})
      }
    );
  }

  async function createPost(
    token: string,
    body: Record<string, unknown>
  ) {
    const response = await submitPost(
      body,
      token
    );

    expect(response.status).toBe(201);

    expect(response.body.data)
      .toBeDefined();

    return response.body.data as RetrievedPost;
  }

  async function requestPost(
    id: number | string,
    token?: string
  ) {
    return runtime.createClient().get(
      "/api/posts/" +
        encodeURIComponent(String(id)),
      token ? { accessToken: token } : {}
    );
  }

  async function getPost(
    id: number | string,
    token?: string
  ) {
    const response = await requestPost(
      id,
      token
    );

    expect(response.status).toBe(200);

    expect(response.body.data)
      .toBeDefined();

    expect(Array.isArray(response.body.data))
      .toBe(false);

    return response.body.data as RetrievedPost;
  }

  async function setupPost(
    overrides: Record<string, unknown> = {}
  ) {
    const hobby = await createHobby(
      "Post integration hobby",
      null
    );

    const token = await loginUser();

    const payload = postPayload(
      hobby.id,
      overrides
    );

    const created = await createPost(
      token,
      payload
    );

    return {
      hobby,
      token,
      payload,
      created
    };
  }

  function expectSafeAuthor(
    post: RetrievedPost
  ) {
    expect(Object.keys(post.user).sort())
      .toEqual(["id", "nickname"]);

    expect(Number(post.user.id))
      .toBeGreaterThan(0);

    expect(typeof post.user.nickname)
      .toBe("string");

    expect(post.user.nickname.length)
      .toBeGreaterThan(0);
  }

  async function expectStoredPost(
    post: RetrievedPost
  ) {
    const rows = await readPosts();

    const matches = rows.filter(
      row => String(row.id) === String(post.id)
    );

    expect(matches).toHaveLength(1);

    const row = matches[0]!;

    expect(row.title).toBe(post.title);

    expect(row.content).toBe(post.content);

    expect(String(row.user_id))
      .toBe(String(post.user.id));

    expect(String(row.hobby_id))
      .toBe(String(post.hobby.id));

    expect(row.ai_summary)
      .toBe(post.aiSummary);

    return row;
  }

  function expectPostDetail(
    detail: RetrievedPost,
    created: RetrievedPost
  ) {
    expect(String(detail.id))
      .toBe(String(created.id));

    expect(detail.title)
      .toBe(created.title);

    expect(detail.content)
      .toBe(created.content);

    expect(detail.aiSummary)
      .toBe(created.aiSummary);

    expect(detail.user)
      .toEqual(created.user);

    expect(String(detail.hobby.id))
      .toBe(String(created.hobby.id));

    expect(detail.hobby.name)
      .toBe(created.hobby.name);

    expect(detail.commentCount)
      .toBe(0);

    expect(Number.isFinite(
      Date.parse(detail.createdAt)
    )).toBe(true);

    expect(Number.isFinite(
      Date.parse(detail.updatedAt)
    )).toBe(true);

    expectSafeAuthor(detail);
  }

  function expectPostError(
    response: {
      status: number;
      body: any;
    },
    status: number,
    code?: string
  ) {
    expect(response.status).toBe(status);

    expect(response.body.success)
      .toBe(false);

    expect(response.body.data)
      .toBeUndefined();

    if (code !== undefined) {
      expect(response.body.code)
        .toBe(code);
    }
  }

  it("creates a post and persists the submitted data", async () => {
    const {
      hobby,
      payload,
      created
    } = await setupPost();

    expect(Number(created.id))
      .toBeGreaterThan(0);

    expect(created.title)
      .toBe(payload.title);

    expect(created.content)
      .toBe(payload.content);

    expect(String(created.hobby.id))
      .toBe(String(hobby.id));

    expect(created.hobby.name)
      .toBe(hobby.name);

    expect(await readPosts())
      .toHaveLength(1);

    await expectStoredPost(created);
  });

  it("stores the authenticated user as the author", async () => {
    const {
      token,
      created
    } = await setupPost();

    const claims = JSON.parse(
      Buffer.from(
        token.split(".")[1]!,
        "base64url"
      ).toString("utf8")
    ) as { sub: string };

    expect(String(created.user.id))
      .toBe(String(claims.sub));

    const stored = await expectStoredPost(
      created
    );

    expect(String(stored.user_id))
      .toBe(String(claims.sub));
  });

  it("retrieves the created post with matching database data", async () => {
    const {
      token,
      created
    } = await setupPost();

    const detail = await getPost(
      created.id,
      token
    );

    expectPostDetail(detail, created);

    await expectStoredPost(detail);
  });

  it("allows public detail retrieval without authentication", async () => {
    const { created } = await setupPost();

    const detail = await getPost(
      created.id
    );

    expectPostDetail(detail, created);
  });

  it("allows another authenticated user to read a public post", async () => {
    const { created } = await setupPost();

    const otherToken = await loginUser();

    const detail = await getPost(
      created.id,
      otherToken
    );

    expectPostDetail(detail, created);
  });

  it("does not expose private author information", async () => {
    const { created } = await setupPost();

    expectSafeAuthor(created);

    const detail = await getPost(
      created.id
    );

    expectSafeAuthor(detail);

    const serialized = JSON.stringify(
      detail
    );

    expect(serialized)
      .not.toMatch(/"password(?:Hash|_hash)?"\s*:/i);

    expect(serialized)
      .not.toMatch(/"email"\s*:/i);

    expect(serialized)
      .not.toMatch(/"refreshToken"\s*:/i);
  });

  it("initializes AI summary to null", async () => {
    const { created } = await setupPost();

    expect(created.aiSummary)
      .toBeNull();

    const detail = await getPost(
      created.id
    );

    expect(detail.aiSummary)
      .toBeNull();

    const row = await expectStoredPost(
      detail
    );

    expect(row.ai_summary)
      .toBeNull();
  });

  it("returns zero comments for a newly created post", async () => {
    const { created } = await setupPost();

    const detail = await getPost(
      created.id
    );

    expect(detail.commentCount)
      .toBe(0);
  });

  it("creates independent posts for the same hobby", async () => {
    const {
      token,
      hobby,
      created
    } = await setupPost();

    const second = await createPost(
      token,
      postPayload(hobby.id, {
        title: "Second independent post"
      })
    );

    expect(String(second.id))
      .not.toBe(String(created.id));

    expect(await readPosts())
      .toHaveLength(2);

    expectPostDetail(
      await getPost(created.id),
      created
    );

    expectPostDetail(
      await getPost(second.id),
      second
    );
  });

  it("preserves separate author relationships", async () => {
    const {
      hobby,
      created
    } = await setupPost();

    const otherToken = await loginUser();

    const second = await createPost(
      otherToken,
      postPayload(hobby.id)
    );

    expect(String(second.user.id))
      .not.toBe(String(created.user.id));

    await expectStoredPost(created);

    await expectStoredPost(second);

    expect(await readPosts())
      .toHaveLength(2);
  });

  it("rejects unauthenticated post creation", async () => {
    const hobby = await createHobby(
      "Unauthenticated post hobby",
      null
    );

    const response = await submitPost(
      postPayload(hobby.id)
    );

    expectPostError(response, 401);

    expect(await readPosts())
      .toEqual([]);
  });

  it("rejects missing required post fields", async () => {
    const {
      token,
      hobby
    } = await setupPost();

    const before = await readPosts();

    for (const field of [
      "hobbyId",
      "title",
      "content"
    ]) {
      const body: Record<string, unknown> =
        postPayload(hobby.id);

      delete body[field];

      const response = await submitPost(
        body,
        token
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      expect(await readPosts())
        .toEqual(before);
    }
  });

  it("rejects attempts to override author and server-owned fields", async () => {
    const {
      token,
      hobby
    } = await setupPost();

    const before = await readPosts();

    for (const extra of [
      { userId: 999 },
      { user_id: 999 },
      { user: { id: 999 } },
      { id: 999 },
      { aiSummary: "Injected summary" },
      { commentCount: 999 }
    ]) {
      const response = await submitPost(
        postPayload(hobby.id, extra),
        token
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      expect(await readPosts())
        .toEqual(before);
    }
  });

  it("rejects creation for a nonexistent hobby", async () => {
    const token = await loginUser();

    const hobby = await createHobby(
      "Deleted post hobby",
      null
    );

    await assertSafeDatabase();

    await repository().delete(hobby.id);

    const response = await submitPost(
      postPayload(hobby.id),
      token
    );

    expectPostError(
      response,
      404,
      "HOBBY_NOT_FOUND"
    );

    expect(await readPosts())
      .toEqual([]);
  });

  it("returns not found for a nonexistent post", async () => {
    const response = await requestPost(
      2147483647
    );

    expectPostError(
      response,
      404,
      "POST_NOT_FOUND"
    );

    expect(await readPosts())
      .toEqual([]);
  });

  it("rejects invalid post identifiers", async () => {
    const { created } = await setupPost();

    const before = await readPosts();

    for (const id of [
      "0",
      "-1",
      "1.5",
      "abc",
      "2147483648",
      "9007199254740992"
    ]) {
      const response = await requestPost(
        id
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );
    }

    expect(await readPosts())
      .toEqual(before);

    expectPostDetail(
      await getPost(created.id),
      created
    );
  });

  it("replays successful creation without inserting another post", async () => {
    const hobby = await createHobby(
      "Post replay hobby",
      null
    );

    const token = await loginUser();

    const key = randomUUID();

    const body = postPayload(hobby.id);

    const first = await submitPost(
      body,
      token,
      key
    );

    expect(first.status).toBe(201);

    const before = await readPosts();

    expect(before).toHaveLength(1);

    for (let i = 0; i < 3; i++) {
      const replay = await submitPost(
        body,
        token,
        key
      );

      expect(replay.status).toBe(201);

      expect(replay.body)
        .toEqual(first.body);

      expect(await readPosts())
        .toEqual(before);
    }
  });

  it("does not create hobby records or stamps as post side effects", async () => {
    await setupPost();

    expect(await readPosts())
      .toHaveLength(1);

    expect(await readRecords())
      .toEqual([]);

    expect(await countStamps())
      .toBe(0);
  });

  it("keeps post detail retrieval read-only", async () => {
    const { created } = await setupPost();

    const before = await readPosts();

    const first = await getPost(
      created.id
    );

    for (let i = 0; i < 5; i++) {
      expect(await getPost(created.id))
        .toEqual(first);
    }

    expect(await readPosts())
      .toEqual(before);
  });

  it("supports successful creation after a rejected request", async () => {
    const hobby = await createHobby(
      "Post recovery hobby",
      null
    );

    const token = await loginUser();

    const rejected = await submitPost(
      postPayload(hobby.id, {
        title: ""
      }),
      token
    );

    expectPostError(
      rejected,
      400,
      "VALIDATION_ERROR"
    );

    expect(await readPosts())
      .toEqual([]);

    const created = await createPost(
      token,
      postPayload(hobby.id)
    );

    expectPostDetail(
      await getPost(created.id),
      created
    );

    expect(await readPosts())
      .toHaveLength(1);

    await expectStoredPost(created);
  });
});
