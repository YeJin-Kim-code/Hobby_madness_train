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

describe("CRUD regression and transaction integrity", () => {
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


  type ActivityStats = {
    hobbyCount: number;
    recordCount: number;
    stampCount: number;
  };

  type MyPageStats = ActivityStats & {
    postCount: number;
    commentCount: number;
  };

  type DashboardData = {
    stats: ActivityStats;
    recentRecords: Array<{
      id: number | string;
      title: string;
      createdAt: string;
      hobby: {
        id: number | string;
        name: string;
      };
    }>;
    recentStamps: Array<{
      id: number | string;
      createdAt: string;
    }>;
  };

  type MyPageData = {
    user: {
      id: number | string;
      email: string;
      nickname: string;
      createdAt: string;
    };
    stats: MyPageStats;
  };

  function userIdFromToken(token: string) {
    const claims = JSON.parse(
      Buffer.from(
        token.split(".")[1]!,
        "base64url"
      ).toString("utf8")
    ) as { sub: string };

    return Number(claims.sub);
  }

  async function getDashboard(
    token: string
  ): Promise<DashboardData> {
    const response = await runtime
      .createClient()
      .get("/api/dashboard", {
        accessToken: token
      });

    expect(response.status).toBe(200);

    expect(response.body.data)
      .toBeDefined();

    return response.body.data;
  }

  async function getMyPage(
    token: string
  ): Promise<MyPageData> {
    const response = await runtime
      .createClient()
      .get("/api/mypage", {
        accessToken: token
      });

    expect(response.status).toBe(200);

    expect(response.body.data)
      .toBeDefined();

    return response.body.data;
  }

  async function setPin(
    token: string,
    hobbyId: number | string,
    pinned: boolean
  ) {
    const client = runtime.createClient();

    const url =
      "/api/hobbies/" + hobbyId + "/pin";

    const response = pinned
      ? await client.post(url, {
          accessToken: token
        })
      : await client.delete(url, {
          accessToken: token
        });

    expect(response.status).toBe(200);
  }

  async function countOwned(
    table: string,
    userId: number,
    pinnedOnly = false
  ) {
    await assertSafeDatabase();

    expect([
      "user_hobbies",
      "hobby_records",
      "stamps",
      "posts",
      "comments"
    ]).toContain(table);

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT COUNT(*) AS total FROM " +
        table +
        " WHERE user_id = ?" +
        (pinnedOnly ? " AND is_pinned = 1" : ""),
        [userId]
      ) as Array<{
        total: number | string;
      }>;

    return Number(rows[0]!.total);
  }

  async function expectedStats(
    token: string
  ): Promise<MyPageStats> {
    const id = userIdFromToken(token);

    return {
      hobbyCount: await countOwned(
        "user_hobbies", id, true
      ),
      recordCount: await countOwned(
        "hobby_records", id
      ),
      stampCount: await countOwned(
        "stamps", id
      ),
      postCount: await countOwned(
        "posts", id
      ),
      commentCount: await countOwned(
        "comments", id
      )
    };
  }


  async function countRecordedHobbies(
    userId: number
  ) {
    await assertSafeDatabase();

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT COUNT(DISTINCT hobby_id) AS total " +
        "FROM hobby_records WHERE user_id = ?",
        [userId]
      ) as Array<{
        total: number | string;
      }>;

    return Number(rows[0]!.total);
  }

  async function expectAggregates(
    token: string,
    overrides: Partial<MyPageStats> = {}
  ) {
    const expected = await expectedStats(token);

    for (const [key, value] of
      Object.entries(overrides)) {
      expect(expected[
        key as keyof MyPageStats
      ]).toBe(value);
    }

    const dashboard = await getDashboard(token);
    const mypage = await getMyPage(token);

    expect(dashboard.stats).toEqual({
      hobbyCount: expected.hobbyCount,
      recordCount: expected.recordCount,
      stampCount: expected.stampCount
    });

    const recordedHobbyCount =
      await countRecordedHobbies(
        userIdFromToken(token)
      );

    expect(mypage.stats).toEqual({
      ...expected,
      hobbyCount: recordedHobbyCount
    });

    expect(String(mypage.user.id))
      .toBe(String(userIdFromToken(token)));

    return { dashboard, mypage };
  }

  async function setupActivity() {
    const hobby = await createHobby(
      "Aggregation hobby",
      null
    );

    const token = await loginUser();

    await setPin(token, hobby.id, true);

    const record = await createRecord(
      token,
      recordPayload(hobby.id)
    );

    const post = await createPost(
      token,
      postPayload(hobby.id)
    );

    const comment = await createComment(
      token,
      post.id
    );

    return {
      hobby,
      token,
      record,
      post,
      comment
    };
  }

  async function aggregationSnapshot() {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const snapshot: Record<string, unknown> = {};

    for (const table of [
      "user_hobbies",
      "hobby_records",
      "stamps",
      "posts",
      "comments"
    ]) {
      snapshot[table] = await source.query(
        "SELECT * FROM " +
        table +
        " ORDER BY id ASC"
      );
    }

    return snapshot;
  }


  async function expectDatabaseIntegrity() {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const stampMetadata =
      source.getMetadata("Stamp");

    function relationColumn(
      propertyName: string
    ) {
      const relation =
        stampMetadata.relations.find(
          item =>
            item.propertyName === propertyName
        );

      const name =
        relation?.joinColumns[0]?.databaseName;

      expect(name).toBeDefined();

      expect(name).toMatch(
        /^[a-zA-Z_][a-zA-Z0-9_]*$/
      );

      return name!;
    }

    const stampRecord =
      relationColumn("record");

    const stampUser =
      relationColumn("user");

    const stampHobby =
      relationColumn("hobby");

    const checks = [
      "SELECT COUNT(*) AS total " +
      "FROM hobby_records r " +
      "LEFT JOIN users u ON u.id = r.user_id " +
      "LEFT JOIN hobbies h ON h.id = r.hobby_id " +
      "WHERE u.id IS NULL OR h.id IS NULL",

      "SELECT COUNT(*) AS total " +
      "FROM posts p " +
      "LEFT JOIN users u ON u.id = p.user_id " +
      "LEFT JOIN hobbies h ON h.id = p.hobby_id " +
      "WHERE u.id IS NULL OR h.id IS NULL",

      "SELECT COUNT(*) AS total " +
      "FROM comments c " +
      "LEFT JOIN users u ON u.id = c.user_id " +
      "LEFT JOIN posts p ON p.id = c.post_id " +
      "WHERE u.id IS NULL OR p.id IS NULL",

      "SELECT COUNT(*) AS total " +
      "FROM user_hobbies uh " +
      "LEFT JOIN users u ON u.id = uh.user_id " +
      "LEFT JOIN hobbies h ON h.id = uh.hobby_id " +
      "WHERE u.id IS NULL OR h.id IS NULL",

      "SELECT COUNT(*) AS total " +
      "FROM stamps s " +
      "LEFT JOIN hobby_records r ON r.id = s." +
      stampRecord +
      " WHERE r.id IS NULL " +
      "OR NOT (s." + stampUser +
      " <=> r.user_id) " +
      "OR NOT (s." + stampHobby +
      " <=> r.hobby_id)",

      "SELECT COUNT(*) AS total FROM (" +
      "SELECT r.id FROM hobby_records r " +
      "LEFT JOIN stamps s ON s." +
      stampRecord +
      " = r.id GROUP BY r.id " +
      "HAVING COUNT(s.id) <> 1" +
      ") AS invalid_record_stamps",

      "SELECT COUNT(*) AS total FROM (" +
      "SELECT user_id, hobby_id " +
      "FROM user_hobbies " +
      "GROUP BY user_id, hobby_id " +
      "HAVING COUNT(*) > 1" +
      ") AS duplicate_pins"
    ];

    for (const sql of checks) {
      const rows = await source.query(sql) as Array<{
          total: number | string;
        }>;

      expect(
        Number(rows[0]!.total),
        sql
      ).toBe(0);
    }
  }

  async function removeRecord(
    token: string,
    recordId: number | string
  ) {
    const response = await runtime
      .createClient()
      .delete(
        "/api/hobby-records/" + recordId,
        {
          accessToken: token,
          idempotencyKey: randomUUID()
        }
      );

    expect(response.status).toBe(200);
  }

  it("preserves integrity in an empty database", async () => {
    await expectDatabaseIntegrity();

    expect(await readRecords())
      .toEqual([]);

    expect(await readPosts())
      .toEqual([]);

    expect(await readCommentRows())
      .toEqual([]);
  });

  it("completes the full CRUD lifecycle without orphaned data", async () => {
    const {
      token,
      hobby,
      record,
      post,
      comment
    } = await setupActivity();

    await expectDatabaseIntegrity();

    await expectAggregates(token, {
      hobbyCount: 1,
      recordCount: 1,
      stampCount: 1,
      postCount: 1,
      commentCount: 1
    });

    const recordUpdate = await runtime
      .createClient()
      .patch(
        "/api/hobby-records/" + record.id,
        {
          accessToken: token,
          idempotencyKey: randomUUID(),
          body: {
            title: "Updated lifecycle record",
            goalAchieved: true
          }
        }
      );

    expect(recordUpdate.status).toBe(200);

    await updatePost(
      token,
      post,
      {
        title: "Updated lifecycle post"
      }
    );

    await updateComment(
      token,
      post.id,
      comment,
      "Updated lifecycle comment"
    );

    await expectDatabaseIntegrity();

    await deleteComment(
      token,
      post.id,
      comment.id
    );

    await deletePost(token, post.id);

    await removeRecord(token, record.id);

    await setPin(token, hobby.id, false);

    await expectAggregates(token, {
      hobbyCount: 0,
      recordCount: 0,
      stampCount: 0,
      postCount: 0,
      commentCount: 0
    });

    await expectDatabaseIntegrity();
  });

  it("preserves independent users throughout CRUD operations", async () => {
    const first = await setupActivity();

    const other = await loginUser();

    await setPin(
      other,
      first.hobby.id,
      true
    );

    const record = await createRecord(
      other,
      recordPayload(first.hobby.id)
    );

    const post = await createPost(
      other,
      postPayload(first.hobby.id)
    );

    await createComment(
      other,
      post.id
    );

    await expectDatabaseIntegrity();

    const before = await expectAggregates(
      other
    );

    await deletePost(
      first.token,
      first.post.id
    );

    await removeRecord(
      first.token,
      first.record.id
    );

    await setPin(
      first.token,
      first.hobby.id,
      false
    );

    expect(await expectAggregates(other))
      .toEqual(before);

    expect(
      (await readRecords()).map(
        row => String(row.id)
      )
    ).toEqual([String(record.id)]);

    await expectDatabaseIntegrity();
  });

  it("preserves all data after rejected cross-user mutations", async () => {
    const {
      hobby,
      record,
      post,
      comment
    } = await setupActivity();

    const other = await loginUser();

    const before = await aggregationSnapshot();

    const requests = [
      runtime.createClient().patch(
        "/api/hobby-records/" + record.id,
        {
          accessToken: other,
          idempotencyKey: randomUUID(),
          body: {
            title: "Forbidden record update"
          }
        }
      ),

      requestPostUpdate(
        other,
        post.id,
        postPayload(hobby.id)
      ),

      requestPostDelete(
        other,
        post.id
      ),

      requestCommentUpdate(
        other,
        comment.id,
        {
          content: "Forbidden comment update"
        }
      ),

      requestCommentDelete(
        other,
        comment.id
      )
    ];

    for (const response of
      await Promise.all(requests)) {
      expectPostError(
        response,
        403,
        "FORBIDDEN"
      );
    }

    expect(await aggregationSnapshot())
      .toEqual(before);

    await expectDatabaseIntegrity();
  });

  it("rolls back multiple table updates after an explicit transaction failure", async () => {
    const {
      record,
      post,
      comment
    } = await setupActivity();

    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const before = await aggregationSnapshot();

    const failure = new Error(
      "ST751_INJECTED_ROLLBACK"
    );

    await expect(
      source.transaction(async manager => {
        await manager.query(
          "UPDATE hobby_records SET title = ? WHERE id = ?",
          ["Uncommitted record", record.id]
        );

        await manager.query(
          "UPDATE posts SET title = ? WHERE id = ?",
          ["Uncommitted post", post.id]
        );

        await manager.query(
          "UPDATE comments SET content = ? WHERE id = ?",
          ["Uncommitted comment", comment.id]
        );

        const rows = await manager.query(
          "SELECT content FROM comments WHERE id = ?",
          [comment.id]
        );

        expect(rows[0].content)
          .toBe("Uncommitted comment");

        throw failure;
      })
    ).rejects.toThrow(
      "ST751_INJECTED_ROLLBACK"
    );

    expect(await aggregationSnapshot())
      .toEqual(before);

    await expectDatabaseIntegrity();
  });

  it("rolls back cascade deletion when the transaction fails", async () => {
    const { post } = await setupActivity();

    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const before = await aggregationSnapshot();

    await expect(
      source.transaction(async manager => {
        await manager.query(
          "DELETE FROM posts WHERE id = ?",
          [post.id]
        );

        const rows = await manager.query(
          "SELECT id FROM comments WHERE post_id = ?",
          [post.id]
        );

        expect(rows).toEqual([]);

        throw new Error(
          "ST751_CASCADE_ROLLBACK"
        );
      })
    ).rejects.toThrow(
      "ST751_CASCADE_ROLLBACK"
    );

    expect(await aggregationSnapshot())
      .toEqual(before);

    await expectDatabaseIntegrity();
  });

  it("rolls back prior changes when a foreign key constraint fails", async () => {
    const { post, comment } =
      await setupActivity();

    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const before = await aggregationSnapshot();

    await expect(
      source.transaction(async manager => {
        await manager.query(
          "UPDATE posts SET title = ? WHERE id = ?",
          ["Must be rolled back", post.id]
        );

        await manager.query(
          "UPDATE comments SET post_id = ? WHERE id = ?",
          [2147483647, comment.id]
        );
      })
    ).rejects.toMatchObject({
      driverError: {
        code: expect.stringMatching(
          /^ER_NO_REFERENCED_ROW(?:_2)?$/
        )
      }
    });

    expect(await aggregationSnapshot())
      .toEqual(before);

    await expectDatabaseIntegrity();
  });

  it("commits valid multi-table changes atomically", async () => {
    const {
      token,
      record,
      post,
      comment
    } = await setupActivity();

    await assertSafeDatabase();

    const source = runtime.getDataSource();

    await source.transaction(async manager => {
      await manager.query(
        "UPDATE hobby_records SET title = ? WHERE id = ?",
        ["Committed record", record.id]
      );

      await manager.query(
        "UPDATE posts SET title = ? WHERE id = ?",
        ["Committed post", post.id]
      );

      await manager.query(
        "UPDATE comments SET content = ? WHERE id = ?",
        ["Committed comment", comment.id]
      );
    });

    const records = await readRecords();

    expect(records.find(
      row => String(row.id) === String(record.id)
    )?.title).toBe("Committed record");

    expect(
      (await getPost(post.id)).title
    ).toBe("Committed post");

    expect(
      (await getComment(post.id, comment.id)).content
    ).toBe("Committed comment");

    await expectAggregates(token, {
      recordCount: 1,
      stampCount: 1,
      postCount: 1,
      commentCount: 1
    });

    await expectDatabaseIntegrity();
  });

  it("preserves integrity after concurrent independent creations", async () => {
    const hobby = await createHobby(
      "Concurrent CRUD hobby",
      null
    );

    const tokens = [
      await loginUser(),
      await loginUser(),
      await loginUser()
    ];

    await Promise.all(
      tokens.map(async (token, index) => {
        await setPin(
          token,
          hobby.id,
          true
        );

        await createRecord(
          token,
          recordPayload(hobby.id, {
            title: "Concurrent record " + index
          })
        );

        const post = await createPost(
          token,
          postPayload(hobby.id, {
            title: "Concurrent post " + index
          })
        );

        await createComment(
          token,
          post.id
        );
      })
    );

    expect(await readRecords())
      .toHaveLength(3);

    expect(await readPosts())
      .toHaveLength(3);

    expect(await readCommentRows())
      .toHaveLength(3);

    for (const token of tokens) {
      await expectAggregates(token, {
        hobbyCount: 1,
        recordCount: 1,
        stampCount: 1,
        postCount: 1,
        commentCount: 1
      });
    }

    await expectDatabaseIntegrity();
  });

  it("preserves stamp integrity across repeated goal transitions", async () => {
    const { token, record } =
      await setupActivity();

    for (const goalAchieved of [
      true,
      false,
      true,
      false,
      true
    ]) {
      const response = await runtime
        .createClient()
        .patch(
          "/api/hobby-records/" + record.id,
          {
            accessToken: token,
            idempotencyKey: randomUUID(),
            body: { goalAchieved }
          }
        );

      expect(response.status).toBe(200);

      await expectAggregates(token, {
        recordCount: 1,
        stampCount: 1
      });

      await expectDatabaseIntegrity();
    }
  });

  it("preserves unrelated activity after cascade deletion", async () => {
    const first = await setupActivity();

    const other = await loginUser();

    const post = await createPost(
      other,
      postPayload(first.hobby.id)
    );

    await createComment(
      other,
      first.post.id
    );

    const protectedComment =
      await createComment(
        other,
        post.id
      );

    await deletePost(
      first.token,
      first.post.id
    );

    expect(await readPosts())
      .toHaveLength(1);

    expect(await readCommentRows())
      .toHaveLength(1);

    await expectStoredComment(
      protectedComment,
      post.id
    );

    await expectAggregates(other, {
      postCount: 1,
      commentCount: 1
    });

    await expectAggregates(first.token, {
      recordCount: 1,
      stampCount: 1,
      postCount: 0,
      commentCount: 0
    });

    await expectDatabaseIntegrity();
  });

  it("supports normal API writes after transaction rollback", async () => {
    const { token, post, comment } =
      await setupActivity();

    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const before = await aggregationSnapshot();

    await expect(
      source.transaction(async manager => {
        await manager.query(
          "DELETE FROM comments WHERE id = ?",
          [comment.id]
        );

        throw new Error(
          "ST751_RECOVERY_ROLLBACK"
        );
      })
    ).rejects.toThrow(
      "ST751_RECOVERY_ROLLBACK"
    );

    expect(await aggregationSnapshot())
      .toEqual(before);

    await updateComment(
      token,
      post.id,
      comment,
      "Recovered after rollback"
    );

    await createComment(
      token,
      post.id,
      "New comment after rollback"
    );

    await expectAggregates(token, {
      commentCount: 2
    });

    await expectDatabaseIntegrity();
  });
});
