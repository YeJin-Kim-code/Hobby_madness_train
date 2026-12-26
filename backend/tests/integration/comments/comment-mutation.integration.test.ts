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

describe("Comment mutation and ownership", () => {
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


  type RetrievedComment = {
    id: number | string;
    content: string;
    createdAt: string;
    updatedAt: string;
    user: {
      id: number | string;
      nickname: string;
    };
  };

  function commentUrl(
    postId: number | string
  ) {
    return "/api/posts/" +
      encodeURIComponent(String(postId)) +
      "/comments";
  }

  async function submitComment(
    postId: number | string,
    body: Record<string, unknown>,
    token?: string,
    key = randomUUID()
  ) {
    return runtime.createClient().post(
      commentUrl(postId),
      {
        body,
        idempotencyKey: key,
        ...(token ? { accessToken: token } : {})
      }
    );
  }

  async function requestComments(
    postId: number | string,
    token?: string
  ) {
    return runtime.createClient().get(
      commentUrl(postId),
      token ? { accessToken: token } : {}
    );
  }

  async function getComments(
    postId: number | string,
    token?: string
  ) {
    const response = await requestComments(
      postId,
      token
    );

    expect(response.status).toBe(200);

    expect(Array.isArray(response.body.data))
      .toBe(true);

    return response.body.data as RetrievedComment[];
  }

  async function createComment(
    token: string,
    postId: number | string,
    content = "Integration test comment"
  ) {
    const response = await submitComment(
      postId,
      { content },
      token
    );

    expect(response.status).toBe(201);

    expect(response.body.data)
      .toBeDefined();

    return response.body.data as RetrievedComment;
  }


  function expectedCommentListItem(
    comment: RetrievedComment,
    postId: number | string
  ): RetrievedComment {
    const created = comment as
      RetrievedComment & {
        post?: {
          id: number | string;
        };
      };

    expect(created.post)
      .toBeDefined();

    expect(String(created.post!.id))
      .toBe(String(postId));

    expect(Object.keys(created).sort())
      .toEqual([
        "content",
        "createdAt",
        "id",
        "post",
        "updatedAt",
        "user"
      ]);

    return {
      id: comment.id,
      content: comment.content,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      user: comment.user
    };
  }

  function expectSafeComment(
    comment: RetrievedComment
  ) {
    expect(Number(comment.id))
      .toBeGreaterThan(0);

    expect(Object.keys(comment.user).sort())
      .toEqual(["id", "nickname"]);

    expect(Number(comment.user.id))
      .toBeGreaterThan(0);

    expect(typeof comment.user.nickname)
      .toBe("string");

    expect(comment.user.nickname.length)
      .toBeGreaterThan(0);

    expect(Number.isFinite(
      Date.parse(comment.createdAt)
    )).toBe(true);

    expect(Number.isFinite(
      Date.parse(comment.updatedAt)
    )).toBe(true);
  }

  async function expectStoredComment(
    comment: RetrievedComment,
    postId: number | string
  ) {
    const rows = await readCommentRows();

    const matches = rows.filter(
      row =>
        String(row.id) === String(comment.id)
    );

    expect(matches).toHaveLength(1);

    const row = matches[0]!;

    expect(row.content)
      .toBe(comment.content);

    expect(String(row.post_id))
      .toBe(String(postId));

    expect(String(row.user_id))
      .toBe(String(comment.user.id));

    return row;
  }

  async function setupComment(
    content = "Integration test comment"
  ) {
    const post = await setupPost();

    const comment = await createComment(
      post.token,
      post.created.id,
      content
    );

    return {
      ...post,
      comment
    };
  }

  function commentIds(
    comments: RetrievedComment[]
  ) {
    return comments.map(
      comment => String(comment.id)
    ).sort();
  }


  async function requestCommentUpdate(
    token: string | undefined,
    id: number | string,
    body: Record<string, unknown>,
    key = randomUUID()
  ) {
    return runtime.createClient().patch(
      "/api/comments/" +
        encodeURIComponent(String(id)),
      {
        body,
        idempotencyKey: key,
        ...(token ? { accessToken: token } : {})
      }
    );
  }

  async function requestCommentDelete(
    token: string | undefined,
    id: number | string,
    key = randomUUID()
  ) {
    return runtime.createClient().delete(
      "/api/comments/" +
        encodeURIComponent(String(id)),
      {
        idempotencyKey: key,
        ...(token ? { accessToken: token } : {})
      }
    );
  }

  async function getComment(
    postId: number | string,
    commentId: number | string
  ) {
    const comments = await getComments(postId);

    const matches = comments.filter(
      item => String(item.id) === String(commentId)
    );

    expect(matches).toHaveLength(1);

    return matches[0]!;
  }

  async function updateComment(
    token: string,
    postId: number | string,
    original: RetrievedComment,
    content: string
  ) {
    const response = await requestCommentUpdate(
      token,
      original.id,
      { content }
    );

    expect(response.status).toBe(200);

    const updated = response.body.data as RetrievedComment;

    expectSafeComment(updated);

    expect(String(updated.id))
      .toBe(String(original.id));

    expect(updated.content)
      .toBe(content);

    expect(updated.user)
      .toEqual(original.user);

    expect(updated.createdAt)
      .toBe(original.createdAt);

    const detail = await getComment(
      postId,
      original.id
    );

    expect(detail).toEqual({
      id: updated.id,
      content: updated.content,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      user: updated.user
    });

    await expectStoredComment(
      detail,
      postId
    );

    return detail;
  }

  async function deleteComment(
    token: string,
    postId: number | string,
    commentId: number | string
  ) {
    const response = await requestCommentDelete(
      token,
      commentId
    );

    expect(response.status).toBe(200);

    const comments = await getComments(postId);

    expect(comments.some(
      item => String(item.id) === String(commentId)
    )).toBe(false);

    const rows = await readCommentRows();

    expect(rows.some(
      row => String(row.id) === String(commentId)
    )).toBe(false);
  }

  it("allows the author to update comment content", async () => {
    const { token, created, comment } =
      await setupComment();

    const updated = await updateComment(
      token,
      created.id,
      comment,
      "Updated comment content"
    );

    expect(updated.content)
      .toBe("Updated comment content");

    expect(await readCommentRows())
      .toHaveLength(1);

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(1);
  });

  it("preserves comment identity and relationships during updates", async () => {
    const { token, created, comment } =
      await setupComment();

    const before = await expectStoredComment(
      comment,
      created.id
    );

    const updated = await updateComment(
      token,
      created.id,
      comment,
      "Relationship preserving update"
    );

    const after = await expectStoredComment(
      updated,
      created.id
    );

    for (const field of [
      "id",
      "post_id",
      "user_id",
      "created_at"
    ]) {
      expect(after[field])
        .toEqual(before[field]);
    }
  });

  it("advances the update timestamp after a mutation", async () => {
    const { token, created, comment } =
      await setupComment();

    const original = await getComment(
      created.id,
      comment.id
    );

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const updated = await updateComment(
      token,
      created.id,
      original,
      "Timestamp update"
    );

    expect(Date.parse(updated.updatedAt))
      .toBeGreaterThan(
        Date.parse(original.updatedAt)
      );
  });

  it("accepts a comment update at the maximum length", async () => {
    const { token, created, comment } =
      await setupComment();

    const content = "a".repeat(300);

    const updated = await updateComment(
      token,
      created.id,
      comment,
      content
    );

    expect(updated.content)
      .toBe(content);
  });

  it("preserves unrelated comments and posts during updates", async () => {
    const { token, created, comment } =
      await setupComment();

    const second = await createComment(
      token,
      created.id,
      "Protected second comment"
    );

    const protectedComment = await getComment(
      created.id,
      second.id
    );

    const beforePosts = await readPosts();

    await updateComment(
      token,
      created.id,
      comment,
      "Only the first comment changes"
    );

    expect(await getComment(
      created.id,
      second.id
    )).toEqual(protectedComment);

    expect(await readPosts())
      .toEqual(beforePosts);

    expect(await readCommentRows())
      .toHaveLength(2);
  });

  it("rejects updates by another authenticated user", async () => {
    const { comment } = await setupComment();

    const otherToken = await loginUser();

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentUpdate(
        otherToken,
        comment.id,
        { content: "Unauthorized update" }
      ),
      403,
      "FORBIDDEN"
    );

    await expectPostStateUnchanged(before);
  });

  it("rejects deletion by another authenticated user", async () => {
    const { comment } = await setupComment();

    const otherToken = await loginUser();

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentDelete(
        otherToken,
        comment.id
      ),
      403,
      "FORBIDDEN"
    );

    await expectPostStateUnchanged(before);
  });

  it("prevents a post owner from updating another user's comment", async () => {
    const { token, created } =
      await setupPost();

    const commenter = await loginUser();

    const comment = await createComment(
      commenter,
      created.id,
      "Comment owned by another user"
    );

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentUpdate(
        token,
        comment.id,
        { content: "Post owner override" }
      ),
      403,
      "FORBIDDEN"
    );

    await expectPostStateUnchanged(before);
  });

  it("prevents a post owner from directly deleting another user's comment", async () => {
    const { token, created } =
      await setupPost();

    const commenter = await loginUser();

    const comment = await createComment(
      commenter,
      created.id
    );

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentDelete(
        token,
        comment.id
      ),
      403,
      "FORBIDDEN"
    );

    await expectPostStateUnchanged(before);
  });

  it("allows a commenter to manage their comment on another user's post", async () => {
    const { created } = await setupPost();

    const commenter = await loginUser();

    const comment = await createComment(
      commenter,
      created.id
    );

    await updateComment(
      commenter,
      created.id,
      comment,
      "Authorized external commenter update"
    );

    await deleteComment(
      commenter,
      created.id,
      comment.id
    );

    expect(await getComments(created.id))
      .toEqual([]);

    expect(await readPosts())
      .toHaveLength(1);
  });

  it("rejects unauthenticated comment updates", async () => {
    const { comment } = await setupComment();

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentUpdate(
        undefined,
        comment.id,
        { content: "Unauthenticated update" }
      ),
      401
    );

    await expectPostStateUnchanged(before);
  });

  it("rejects unauthenticated comment deletion", async () => {
    const { comment } = await setupComment();

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentDelete(
        undefined,
        comment.id
      ),
      401
    );

    await expectPostStateUnchanged(before);
  });

  it("rejects missing and invalid comment update content", async () => {
    const { token, comment } =
      await setupComment();

    const before = await postListSnapshot();

    for (const body of [
      {},
      { content: null },
      { content: 123 },
      { content: true },
      { content: [] },
      { content: {} },
      { content: "" },
      { content: "   " },
      { content: "a".repeat(301) }
    ]) {
      expectPostError(
        await requestCommentUpdate(
          token,
          comment.id,
          body
        ),
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects updates to server-owned comment fields", async () => {
    const { token, comment } =
      await setupComment();

    const before = await postListSnapshot();

    for (const extra of [
      { id: 999 },
      { userId: 999 },
      { user_id: 999 },
      { user: { id: 999 } },
      { postId: 999 },
      { post_id: 999 },
      { post: { id: 999 } },
      { createdAt: "2026-01-01" },
      { updatedAt: "2026-01-01" }
    ]) {
      expectPostError(
        await requestCommentUpdate(
          token,
          comment.id,
          {
            content: "Injected update",
            ...extra
          }
        ),
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects invalid comment IDs for update and deletion", async () => {
    const { token } = await setupComment();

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
        await requestCommentUpdate(
          token,
          id,
          { content: "Invalid ID update" }
        ),
        400,
        "VALIDATION_ERROR"
      );

      expectPostError(
        await requestCommentDelete(token, id),
        400,
        "VALIDATION_ERROR"
      );
    }

    await expectPostStateUnchanged(before);
  });

  it("allows the author to delete their comment", async () => {
    const { token, created, comment } =
      await setupComment();

    await deleteComment(
      token,
      created.id,
      comment.id
    );

    expect(await readCommentRows())
      .toEqual([]);

    expect(await getComments(created.id))
      .toEqual([]);

    expect(await readPosts())
      .toHaveLength(1);

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(0);
  });

  it("decrements comment counts in post detail and list after deletion", async () => {
    const { token, created, comment } =
      await setupComment();

    const second = await createComment(
      token,
      created.id,
      "Remaining comment"
    );

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(2);

    await deleteComment(
      token,
      created.id,
      comment.id
    );

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(1);

    const list = await getPostList();

    const target = list.find(
      item =>
        String(item.id) === String(created.id)
    );

    expect(target).toBeDefined();

    expect(target!.commentCount)
      .toBe(1);

    expect(await getComments(created.id))
      .toEqual([
        expectedCommentListItem(
          second,
          created.id
        )
      ]);
  });

  it("preserves unrelated comments and posts during deletion", async () => {
    const {
      token,
      hobby,
      created,
      comment
    } = await setupComment();

    const otherToken = await loginUser();

    const otherPost = await createPost(
      otherToken,
      postPayload(hobby.id, {
        title: "Protected separate post"
      })
    );

    const otherComment = await createComment(
      otherToken,
      otherPost.id
    );

    const samePostComment = await createComment(
      otherToken,
      created.id
    );

    const protectedPost =
      await getPost(otherPost.id);

    const protectedRows = (
      await readCommentRows()
    ).filter(
      row => String(row.id) !== String(comment.id)
    );

    await deleteComment(
      token,
      created.id,
      comment.id
    );

    expect(await readCommentRows())
      .toEqual(protectedRows);

    expect(await getPost(otherPost.id))
      .toEqual(protectedPost);

    expect(await getComments(otherPost.id))
      .toEqual([
        expectedCommentListItem(
          otherComment,
          otherPost.id
        )
      ]);

    expect(await getComments(created.id))
      .toEqual([
        expectedCommentListItem(
          samePostComment,
          created.id
        )
      ]);
  });

  it("returns not found for mutations of a deleted comment", async () => {
    const { token, created, comment } =
      await setupComment();

    await deleteComment(
      token,
      created.id,
      comment.id
    );

    const before = await postListSnapshot();

    expectPostError(
      await requestCommentUpdate(
        token,
        comment.id,
        { content: "Deleted comment update" }
      ),
      404,
      "COMMENT_NOT_FOUND"
    );

    expectPostError(
      await requestCommentDelete(
        token,
        comment.id
      ),
      404,
      "COMMENT_NOT_FOUND"
    );

    await expectPostStateUnchanged(before);
  });

  it("replays a successful comment update without another mutation", async () => {
    const { token, comment } =
      await setupComment();

    const key = randomUUID();

    const body = {
      content: "Idempotent comment update"
    };

    const first = await requestCommentUpdate(
      token,
      comment.id,
      body,
      key
    );

    expect(first.status).toBe(200);

    const before = await postListSnapshot();

    for (let i = 0; i < 3; i++) {
      const replay = await requestCommentUpdate(
        token,
        comment.id,
        body,
        key
      );

      expect(replay.status).toBe(200);

      expect(replay.body)
        .toEqual(first.body);

      await expectPostStateUnchanged(before);
    }
  });

  it("replays a successful comment deletion using the same key", async () => {
    const { token, created, comment } =
      await setupComment();

    const key = randomUUID();

    const first = await requestCommentDelete(
      token,
      comment.id,
      key
    );

    expect(first.status).toBe(200);

    expect(await readCommentRows())
      .toEqual([]);

    const before = await postListSnapshot();

    for (let i = 0; i < 3; i++) {
      const replay = await requestCommentDelete(
        token,
        comment.id,
        key
      );

      expect(replay.status).toBe(200);

      expect(replay.body)
        .toEqual(first.body);

      await expectPostStateUnchanged(before);
    }

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(0);
  });

  it("supports authorized mutations after rejected ownership attempts", async () => {
    const { token, created, comment } =
      await setupComment();

    const otherToken = await loginUser();

    expectPostError(
      await requestCommentUpdate(
        otherToken,
        comment.id,
        { content: "Unauthorized attempt" }
      ),
      403,
      "FORBIDDEN"
    );

    expectPostError(
      await requestCommentDelete(
        otherToken,
        comment.id
      ),
      403,
      "FORBIDDEN"
    );

    await updateComment(
      token,
      created.id,
      comment,
      "Recovered authorized update"
    );

    await deleteComment(
      token,
      created.id,
      comment.id
    );

    expect(await readCommentRows())
      .toEqual([]);

    const recovered = await createComment(
      token,
      created.id,
      "New comment after deletion"
    );

    await expectStoredComment(
      recovered,
      created.id
    );

    expect(await getComments(created.id))
      .toEqual([
        expectedCommentListItem(
          recovered,
          created.id
        )
      ]);
  });
});
