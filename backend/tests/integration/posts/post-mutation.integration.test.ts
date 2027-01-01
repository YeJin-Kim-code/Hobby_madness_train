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

describe("Post mutation and ownership", () => {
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


  async function requestPostList(
    suffix = "",
    token?: string
  ) {
    return runtime.createClient().get(
      "/api/posts" + suffix,
      token ? { accessToken: token } : {}
    );
  }

  async function getPostList(
    suffix = "",
    token?: string
  ) {
    const response = await requestPostList(
      suffix,
      token
    );

    expect(response.status).toBe(200);

    expect(Array.isArray(response.body.data))
      .toBe(true);

    return response.body.data as RetrievedPost[];
  }

  function postIds(posts: RetrievedPost[]) {
    return posts.map(
      post => String(post.id)
    ).sort();
  }

  async function createCommentFixture(
    post: RetrievedPost,
    content: string,
    authorId: number | string = post.user.id
  ) {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const metadata =
      source.getMetadata("Comment");

    expect(metadata.tableName)
      .toBe("comments");

    const postColumn = metadata.relations
      .find(relation =>
        relation.propertyName === "post"
      )?.joinColumns[0]?.databaseName;

    const userColumn = metadata.relations
      .find(relation =>
        relation.propertyName === "user"
      )?.joinColumns[0]?.databaseName;

    const contentColumn = metadata.columns
      .find(column =>
        column.propertyName === "content"
      )?.databaseName;

    for (const name of [
      postColumn,
      userColumn,
      contentColumn
    ]) {
      if (
        typeof name !== "string" ||
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      ) {
        throw new Error(
          "Unsafe comment fixture metadata"
        );
      }
    }

    await source.query(
      "INSERT INTO comments (" +
        postColumn + ", " +
        userColumn + ", " +
        contentColumn +
        ") VALUES (?, ?, ?)",
      [
        post.id,
        authorId,
        content
      ]
    );
  }

  async function readCommentRows() {
    await assertSafeDatabase();

    return await runtime.getDataSource().query(
      "SELECT * FROM comments ORDER BY id ASC"
    ) as Record<string, unknown>[];
  }

  async function postListSnapshot() {
    return {
      posts: await readPosts(),
      comments: await readCommentRows()
    };
  }

  async function setupMultiplePosts() {
    const {
      token,
      hobby,
      created
    } = await setupPost();

    const second = await createPost(
      token,
      postPayload(hobby.id, {
        title: "Second list post"
      })
    );

    const third = await createPost(
      token,
      postPayload(hobby.id, {
        title: "Third list post"
      })
    );

    return {
      token,
      hobby,
      posts: [created, second, third]
    };
  }


  async function requestPostUpdate(
    token: string | undefined,
    id: number | string,
    body: Record<string, unknown>,
    key = randomUUID()
  ) {
    return runtime.createClient().put(
      "/api/posts/" +
        encodeURIComponent(String(id)),
      {
        body,
        idempotencyKey: key,
        ...(token ? { accessToken: token } : {})
      }
    );
  }

  async function requestPostDelete(
    token: string | undefined,
    id: number | string,
    key = randomUUID()
  ) {
    return runtime.createClient().delete(
      "/api/posts/" +
        encodeURIComponent(String(id)),
      {
        idempotencyKey: key,
        ...(token ? { accessToken: token } : {})
      }
    );
  }

  async function updatePost(
    token: string,
    original: RetrievedPost,
    overrides: Record<string, unknown> = {}
  ) {
    const body = {
      hobbyId: Number(original.hobby.id),
      title: original.title,
      content: original.content,
      ...overrides
    };

    const response = await requestPostUpdate(
      token,
      original.id,
      body
    );

    expect(response.status).toBe(200);

    expect(String(response.body.data.id))
      .toBe(String(original.id));

    const detail = await getPost(
      original.id
    );

    expect(detail.title).toBe(body.title);
    expect(detail.content).toBe(body.content);

    expect(String(detail.hobby.id))
      .toBe(String(body.hobbyId));

    expect(detail.user)
      .toEqual(original.user);

    expect(detail.createdAt)
      .toBe(original.createdAt);

    expectSafeAuthor(detail);

    await expectStoredPost(detail);

    return detail;
  }

  async function deletePost(
    token: string,
    id: number | string
  ) {
    const response = await requestPostDelete(
      token,
      id
    );

    expect(response.status).toBe(200);

    expectPostError(
      await requestPost(id),
      404,
      "POST_NOT_FOUND"
    );
  }

  async function expectPostStateUnchanged(
    before: Awaited<
      ReturnType<typeof postListSnapshot>
    >
  ) {
    expect(await postListSnapshot())
      .toEqual(before);
  }

  it("allows the author to update the title", async () => {
    const { token, created } =
      await setupPost();

    const updated = await updatePost(
      token,
      created,
      { title: "Updated post title" }
    );

    expect(updated.title)
      .toBe("Updated post title");

    expect(updated.content)
      .toBe(created.content);

    expect(updated.hobby)
      .toEqual(created.hobby);

    expect(await readPosts())
      .toHaveLength(1);
  });

  it("allows the author to update the content", async () => {
    const { token, created } =
      await setupPost();

    const updated = await updatePost(
      token,
      created,
      { content: "Updated post content" }
    );

    expect(updated.content)
      .toBe("Updated post content");

    expect(updated.title)
      .toBe(created.title);
  });

  it("allows the author to change the hobby", async () => {
    const { token, created } =
      await setupPost();

    const other = await createHobby(
      "Updated post hobby",
      null
    );

    const updated = await updatePost(
      token,
      created,
      { hobbyId: Number(other.id) }
    );

    expect(updated.hobby.name)
      .toBe(other.name);

    expect(String(updated.hobby.id))
      .not.toBe(String(created.hobby.id));

    expect(await readPosts())
      .toHaveLength(1);
  });

  it("updates all editable fields without changing identity", async () => {
    const { token, created } =
      await setupPost();

    const other = await createHobby(
      "Full update hobby",
      null
    );

    const updated = await updatePost(
      token,
      created,
      {
        hobbyId: Number(other.id),
        title: "Complete updated title",
        content: "Complete updated content"
      }
    );

    expect(String(updated.id))
      .toBe(String(created.id));

    expect(updated.user)
      .toEqual(created.user);

    expect(updated.createdAt)
      .toBe(created.createdAt);
  });

  it("advances the update timestamp after a mutation", async () => {
    const { token, created } =
      await setupPost();

    const original = await getPost(
      created.id
    );

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const updated = await updatePost(
      token,
      original,
      { title: "Timestamp update" }
    );

    expect(Date.parse(updated.updatedAt))
      .toBeGreaterThan(
        Date.parse(original.updatedAt)
      );
  });

  it("preserves linked comments during post updates", async () => {
    const { token, created } =
      await setupPost();

    await createCommentFixture(
      created,
      "Preserved comment one"
    );

    await createCommentFixture(
      created,
      "Preserved comment two"
    );

    const before = await readCommentRows();

    const updated = await updatePost(
      token,
      created,
      { content: "Updated with comments" }
    );

    expect(updated.commentCount)
      .toBe(2);

    expect(await readCommentRows())
      .toEqual(before);
  });

  it("rejects updates by another authenticated user", async () => {
    const { created } = await setupPost();

    const otherToken = await loginUser();

    const before = await postListSnapshot();

    const response = await requestPostUpdate(
      otherToken,
      created.id,
      postPayload(created.hobby.id, {
        title: "Unauthorized title"
      })
    );

    expectPostError(
      response,
      403,
      "FORBIDDEN"
    );

    await expectPostStateUnchanged(before);
  });

  it("rejects deletion by another authenticated user", async () => {
    const { created } = await setupPost();

    const otherToken = await loginUser();

    await createCommentFixture(
      created,
      "Protected comment"
    );

    const before = await postListSnapshot();

    const response = await requestPostDelete(
      otherToken,
      created.id
    );

    expectPostError(
      response,
      403,
      "FORBIDDEN"
    );

    await expectPostStateUnchanged(before);

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(1);
  });

  it("rejects unauthenticated updates", async () => {
    const { created } = await setupPost();

    const before = await postListSnapshot();

    const response = await requestPostUpdate(
      undefined,
      created.id,
      postPayload(created.hobby.id)
    );

    expectPostError(response, 401);

    await expectPostStateUnchanged(before);
  });

  it("rejects unauthenticated deletion", async () => {
    const { created } = await setupPost();

    const before = await postListSnapshot();

    const response = await requestPostDelete(
      undefined,
      created.id
    );

    expectPostError(response, 401);

    await expectPostStateUnchanged(before);
  });

  it("requires every editable field in a PUT request", async () => {
    const { token, created } =
      await setupPost();

    const before = await postListSnapshot();

    for (const field of [
      "hobbyId",
      "title",
      "content"
    ]) {
      const body: Record<string, unknown> =
        postPayload(created.hobby.id);

      delete body[field];

      const response = await requestPostUpdate(
        token,
        created.id,
        body
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects invalid update field values", async () => {
    const { token, created } =
      await setupPost();

    const before = await postListSnapshot();

    for (const extra of [
      { title: "" },
      { title: " " },
      { title: "a".repeat(256) },
      { content: "" },
      { content: "a".repeat(10001) },
      { hobbyId: 0 },
      { hobbyId: -1 },
      { hobbyId: 1.5 }
    ]) {
      const response = await requestPostUpdate(
        token,
        created.id,
        postPayload(created.hobby.id, extra)
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects changes to server-owned fields", async () => {
    const { token, created } =
      await setupPost();

    const before = await postListSnapshot();

    for (const extra of [
      { id: 999 },
      { userId: 999 },
      { user_id: 999 },
      { user: { id: 999 } },
      { aiSummary: "Injected summary" },
      { commentCount: 999 },
      { createdAt: "2026-01-01" }
    ]) {
      const response = await requestPostUpdate(
        token,
        created.id,
        postPayload(created.hobby.id, extra)
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects an update to a nonexistent hobby", async () => {
    const { token, created } =
      await setupPost();

    const removed = await createHobby(
      "Removed mutation hobby",
      null
    );

    await assertSafeDatabase();

    await repository().delete(removed.id);

    const before = await postListSnapshot();

    const response = await requestPostUpdate(
      token,
      created.id,
      postPayload(removed.id)
    );

    expectPostError(
      response,
      404,
      "HOBBY_NOT_FOUND"
    );

    await expectPostStateUnchanged(before);
  });

  it("rejects invalid post IDs for update and deletion", async () => {
    const { token, created } =
      await setupPost();

    const before = await postListSnapshot();

    for (const id of [
      "0",
      "-1",
      "1.5",
      "abc",
      "2147483648",
      "9007199254740992"
    ]) {
      expectPostError(
        await requestPostUpdate(
          token,
          id,
          postPayload(created.hobby.id)
        ),
        400,
        "VALIDATION_ERROR"
      );

      expectPostError(
        await requestPostDelete(token, id),
        400,
        "VALIDATION_ERROR"
      );
    }

    await expectPostStateUnchanged(before);
  });

  it("returns not found when updating or deleting a missing post", async () => {
    const { token, created } =
      await setupPost();

    await deletePost(token, created.id);

    const before = await postListSnapshot();

    expectPostError(
      await requestPostUpdate(
        token,
        created.id,
        postPayload(created.hobby.id)
      ),
      404,
      "POST_NOT_FOUND"
    );

    expectPostError(
      await requestPostDelete(
        token,
        created.id
      ),
      404,
      "POST_NOT_FOUND"
    );

    await expectPostStateUnchanged(before);
  });

  it("allows the author to delete a post", async () => {
    const { token, created } =
      await setupPost();

    await deletePost(
      token,
      created.id
    );

    expect(await readPosts())
      .toEqual([]);

    expect(await getPostList())
      .toEqual([]);
  });

  it("cascades post deletion to linked comments", async () => {
    const { token, created } =
      await setupPost();

    await createCommentFixture(
      created,
      "Cascade comment one"
    );

    await createCommentFixture(
      created,
      "Cascade comment two"
    );

    expect(await readCommentRows())
      .toHaveLength(2);

    await deletePost(
      token,
      created.id
    );

    expect(await readPosts())
      .toEqual([]);

    expect(await readCommentRows())
      .toEqual([]);
  });

  it("preserves unrelated posts and comments during deletion", async () => {
    const { token, hobby, created } =
      await setupPost();

    const otherToken = await loginUser();

    const other = await createPost(
      otherToken,
      postPayload(hobby.id, {
        title: "Unrelated protected post"
      })
    );

    await createCommentFixture(
      other,
      "Unrelated protected comment"
    );

    const protectedComments =
      await readCommentRows();

    const protectedPost =
      await getPost(other.id);

    await createCommentFixture(
      created,
      "Comment to be deleted"
    );

    await deletePost(
      token,
      created.id
    );

    expect(await readPosts())
      .toHaveLength(1);

    expect(await getPost(other.id))
      .toEqual(protectedPost);

    expect(await readCommentRows())
      .toEqual(protectedComments);
  });

  it("replays an update without changing persisted data again", async () => {
    const { token, created } =
      await setupPost();

    const key = randomUUID();

    const body = postPayload(
      created.hobby.id,
      { title: "Idempotent update" }
    );

    const first = await requestPostUpdate(
      token,
      created.id,
      body,
      key
    );

    expect(first.status).toBe(200);

    const before = await postListSnapshot();

    for (let i = 0; i < 3; i++) {
      const replay = await requestPostUpdate(
        token,
        created.id,
        body,
        key
      );

      expect(replay.status).toBe(200);

      expect(replay.body)
        .toEqual(first.body);

      await expectPostStateUnchanged(before);
    }
  });

  it("replays successful deletion using the same idempotency key", async () => {
    const { token, created } =
      await setupPost();

    await createCommentFixture(
      created,
      "Idempotent deletion comment"
    );

    const key = randomUUID();

    const first = await requestPostDelete(
      token,
      created.id,
      key
    );

    expect(first.status).toBe(200);

    expect(await readPosts())
      .toEqual([]);

    expect(await readCommentRows())
      .toEqual([]);

    for (let i = 0; i < 3; i++) {
      const replay = await requestPostDelete(
        token,
        created.id,
        key
      );

      expect(replay.status).toBe(200);

      expect(replay.body)
        .toEqual(first.body);

      expect(await readPosts())
        .toEqual([]);

      expect(await readCommentRows())
        .toEqual([]);
    }
  });

  it("supports authorized mutations after rejected ownership attempts", async () => {
    const { token, created } =
      await setupPost();

    const otherToken = await loginUser();

    expectPostError(
      await requestPostUpdate(
        otherToken,
        created.id,
        postPayload(created.hobby.id)
      ),
      403,
      "FORBIDDEN"
    );

    expectPostError(
      await requestPostDelete(
        otherToken,
        created.id
      ),
      403,
      "FORBIDDEN"
    );

    await updatePost(
      token,
      created,
      { title: "Recovered authorized update" }
    );

    await deletePost(
      token,
      created.id
    );

    expect(await readPosts())
      .toEqual([]);
  });
});
