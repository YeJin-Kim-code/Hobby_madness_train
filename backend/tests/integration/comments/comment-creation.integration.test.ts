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

describe("Comment creation and retrieval", () => {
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

  it("returns an empty comment list for a new post", async () => {
    const { created } = await setupPost();

    expect(await getComments(created.id))
      .toEqual([]);

    expect(await readCommentRows())
      .toEqual([]);

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(0);
  });

  it("creates and persists a valid comment", async () => {
    const { created, comment } =
      await setupComment();

    expect(comment.content)
      .toBe("Integration test comment");

    expectSafeComment(comment);

    await expectStoredComment(
      comment,
      created.id
    );

    expect(await readCommentRows())
      .toHaveLength(1);
  });

  it("stores the authenticated user as comment author", async () => {
    const { token, created, comment } =
      await setupComment();

    const claims = JSON.parse(
      Buffer.from(
        token.split(".")[1]!,
        "base64url"
      ).toString("utf8")
    ) as { sub: string };

    expect(String(comment.user.id))
      .toBe(String(claims.sub));

    const row = await expectStoredComment(
      comment,
      created.id
    );

    expect(String(row.user_id))
      .toBe(String(claims.sub));
  });

  it("retrieves the created comment through the public API", async () => {
    const { created, comment } =
      await setupComment();

    const comments = await getComments(
      created.id
    );

    expect(comments).toHaveLength(1);

    expect(comments[0])
      .toEqual(
        expectedCommentListItem(
          comment,
          created.id
        )
      );

    await expectStoredComment(
      comments[0]!,
      created.id
    );
  });

  it("returns the same comments to authenticated and anonymous clients", async () => {
    const { token, created } =
      await setupComment();

    const otherToken = await loginUser();

    const anonymous = await getComments(
      created.id
    );

    expect(await getComments(
      created.id,
      token
    )).toEqual(anonymous);

    expect(await getComments(
      created.id,
      otherToken
    )).toEqual(anonymous);
  });

  it("allows another user to comment on a public post", async () => {
    const { created, comment } =
      await setupComment();

    const otherToken = await loginUser();

    const second = await createComment(
      otherToken,
      created.id,
      "Comment from another user"
    );

    expect(String(second.user.id))
      .not.toBe(String(comment.user.id));

    expect(String(second.user.id))
      .not.toBe(String(created.user.id));

    await expectStoredComment(
      second,
      created.id
    );

    expect(commentIds(
      await getComments(created.id)
    )).toEqual(commentIds([
      comment,
      second
    ]));
  });

  it("does not expose private author information", async () => {
    const { created, comment } =
      await setupComment();

    expectSafeComment(comment);

    const comments = await getComments(
      created.id
    );

    for (const item of comments) {
      expectSafeComment(item);
    }

    const serialized = JSON.stringify(
      comments
    );

    expect(serialized)
      .not.toMatch(/"email"\s*:/i);

    expect(serialized)
      .not.toMatch(/"password(?:Hash|_hash)?"\s*:/i);

    expect(serialized)
      .not.toMatch(/"refreshToken"\s*:/i);
  });

  it("isolates comment lists by post", async () => {
    const {
      token,
      hobby,
      created,
      comment
    } = await setupComment();

    const other = await createPost(
      token,
      postPayload(hobby.id, {
        title: "Separate comment post"
      })
    );

    const second = await createComment(
      token,
      other.id,
      "Separate post comment"
    );

    expect(commentIds(
      await getComments(created.id)
    )).toEqual([String(comment.id)]);

    expect(commentIds(
      await getComments(other.id)
    )).toEqual([String(second.id)]);

    await expectStoredComment(
      comment,
      created.id
    );

    await expectStoredComment(
      second,
      other.id
    );
  });

  it("returns all independently created comments exactly once", async () => {
    const {
      token,
      created,
      comment
    } = await setupComment();

    const second = await createComment(
      token,
      created.id,
      "Second comment"
    );

    const third = await createComment(
      token,
      created.id,
      "Third comment"
    );

    const comments = await getComments(
      created.id
    );

    expect(comments).toHaveLength(3);

    expect(commentIds(comments))
      .toEqual(commentIds([
        comment,
        second,
        third
      ]));

    expect(new Set(commentIds(comments)).size)
      .toBe(3);

    expect(await readCommentRows())
      .toHaveLength(3);
  });

  it("updates the post comment count after each creation", async () => {
    const { token, created } =
      await setupPost();

    for (let i = 1; i <= 3; i++) {
      await createComment(
        token,
        created.id,
        "Counted comment " + i
      );

      expect(
        (await getPost(created.id)).commentCount
      ).toBe(i);

      const list = await getPostList();

      const post = list.find(
        item =>
          String(item.id) === String(created.id)
      );

      expect(post).toBeDefined();

      expect(post!.commentCount)
        .toBe(i);

      expect(await getComments(created.id))
        .toHaveLength(i);
    }
  });

  it("accepts the maximum permitted comment length", async () => {
    const { token, created } =
      await setupPost();

    const content = "a".repeat(300);

    const comment = await createComment(
      token,
      created.id,
      content
    );

    expect(comment.content)
      .toBe(content);

    await expectStoredComment(
      comment,
      created.id
    );
  });

  it("rejects unauthenticated comment creation", async () => {
    const { created } = await setupPost();

    const before = await postListSnapshot();

    const response = await submitComment(
      created.id,
      { content: "Unauthorized comment" }
    );

    expectPostError(response, 401);

    await expectPostStateUnchanged(before);
  });

  it("rejects missing and invalid comment content", async () => {
    const { token, created } =
      await setupPost();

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
      const response = await submitComment(
        created.id,
        body,
        token
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects attempts to override server-owned comment fields", async () => {
    const { token, created } =
      await setupPost();

    const before = await postListSnapshot();

    for (const extra of [
      { id: 999 },
      { userId: 999 },
      { user_id: 999 },
      { user: { id: 999 } },
      { postId: 999 },
      { post_id: 999 },
      { post: { id: 999 } },
      { createdAt: "2026-01-01" }
    ]) {
      const response = await submitComment(
        created.id,
        {
          content: "Injected comment",
          ...extra
        },
        token
      );

      expectPostError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      await expectPostStateUnchanged(before);
    }
  });

  it("rejects comment creation for a deleted post", async () => {
    const { token, created } =
      await setupPost();

    await deletePost(
      token,
      created.id
    );

    const before = await postListSnapshot();

    const response = await submitComment(
      created.id,
      { content: "Orphan comment attempt" },
      token
    );

    expectPostError(
      response,
      404,
      "POST_NOT_FOUND"
    );

    await expectPostStateUnchanged(before);

    expect(await readCommentRows())
      .toEqual([]);
  });

  it("rejects invalid post IDs for comment creation and retrieval", async () => {
    const { token } = await setupPost();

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
        await submitComment(
          id,
          { content: "Invalid post comment" },
          token
        ),
        400,
        "VALIDATION_ERROR"
      );

      expectPostError(
        await requestComments(id),
        400,
        "VALIDATION_ERROR"
      );
    }

    await expectPostStateUnchanged(before);
  });

  it("replays comment creation without inserting duplicate comments", async () => {
    const { token, created } =
      await setupPost();

    const key = randomUUID();

    const body = {
      content: "Idempotent comment"
    };

    const first = await submitComment(
      created.id,
      body,
      token,
      key
    );

    expect(first.status).toBe(201);

    const before = await postListSnapshot();

    expect(await readCommentRows())
      .toHaveLength(1);

    for (let i = 0; i < 5; i++) {
      const replay = await submitComment(
        created.id,
        body,
        token,
        key
      );

      expect(replay.status).toBe(201);

      expect(replay.body)
        .toEqual(first.body);

      await expectPostStateUnchanged(before);
    }

    expect(await getComments(created.id))
      .toHaveLength(1);

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(1);
  });

  it("allows identical content with different idempotency keys", async () => {
    const { token, created } =
      await setupPost();

    const first = await createComment(
      token,
      created.id,
      "Repeated intentional content"
    );

    const second = await createComment(
      token,
      created.id,
      "Repeated intentional content"
    );

    expect(String(first.id))
      .not.toBe(String(second.id));

    expect(first.content)
      .toBe(second.content);

    expect(await getComments(created.id))
      .toHaveLength(2);

    expect(await readCommentRows())
      .toHaveLength(2);
  });

  it("keeps repeated comment retrieval read-only", async () => {
    const { created, comment } =
      await setupComment();

    const before = await postListSnapshot();

    for (let i = 0; i < 5; i++) {
      expect(await getComments(created.id))
        .toEqual([
          expectedCommentListItem(
            comment,
            created.id
          )
        ]);
    }

    await expectPostStateUnchanged(before);
  });

  it("supports valid comment creation after rejected requests", async () => {
    const { token, created } =
      await setupPost();

    const rejected = await submitComment(
      created.id,
      { content: "" },
      token
    );

    expectPostError(
      rejected,
      400,
      "VALIDATION_ERROR"
    );

    expect(await readCommentRows())
      .toEqual([]);

    const comment = await createComment(
      token,
      created.id,
      "Recovered valid comment"
    );

    expect(await getComments(created.id))
        .toEqual([
          expectedCommentListItem(
            comment,
            created.id
          )
        ]);

    await expectStoredComment(
      comment,
      created.id
    );

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(1);
  });
});
