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

describe("Dashboard and MyPage aggregation", () => {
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

  it("returns zero activity for a new user", async () => {
    const token = await loginUser();

    const { dashboard } = await expectAggregates(
      token,
      {
        hobbyCount: 0,
        recordCount: 0,
        stampCount: 0,
        postCount: 0,
        commentCount: 0
      }
    );

    expect(dashboard.recentRecords)
      .toEqual([]);

    expect(dashboard.recentStamps)
      .toEqual([]);
  });

  it("returns the authenticated user's profile", async () => {
    const token = await loginUser();

    const data = await getMyPage(token);

    expect(String(data.user.id))
      .toBe(String(userIdFromToken(token)));

    await assertSafeDatabase();

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id, email, nickname FROM users WHERE id = ?",
        [userIdFromToken(token)]
      );

    expect(rows).toHaveLength(1);

    expect(data.user.email)
      .toBe(rows[0].email);

    expect(data.user.nickname)
      .toBe(rows[0].nickname);

    expect(Number.isFinite(
      Date.parse(data.user.createdAt)
    )).toBe(true);
  });

  it("does not expose private authentication fields", async () => {
    const token = await loginUser();

    const { dashboard, mypage } =
      await expectAggregates(token);

    expect(Object.keys(mypage.user).sort())
      .toEqual([
        "createdAt",
        "email",
        "id",
        "nickname"
      ]);

    const serialized = JSON.stringify({
      dashboard,
      mypage
    });

    expect(serialized).not.toMatch(
      /"password(?:Hash|_hash)?"\s*:/i
    );

    expect(serialized).not.toMatch(
      /"(?:accessToken|refreshToken|token_hash)"\s*:/i
    );
  });

  it("distinguishes pinned hobbies from recorded hobbies", async () => {
    const token = await loginUser();

    const first = await createHobby(
      "Pinned aggregation hobby",
      null
    );

    await createHobby(
      "Unpinned catalog hobby",
      null
    );

    await setPin(token, first.id, true);

    await expectAggregates(token, {
      hobbyCount: 1
    });
  });

  it("updates pinned hobby counts independently of recorded hobbies", async () => {
    const token = await loginUser();

    const hobby = await createHobby(
      "Repin aggregation hobby",
      null
    );

    await setPin(token, hobby.id, true);

    await expectAggregates(token, {
      hobbyCount: 1
    });

    await setPin(token, hobby.id, false);

    await expectAggregates(token, {
      hobbyCount: 0
    });

    await setPin(token, hobby.id, true);

    await expectAggregates(token, {
      hobbyCount: 1
    });
  });

  it("counts records and generated stamps", async () => {
    const { token, hobby } =
      await setupActivity();

    await createRecord(
      token,
      recordPayload(hobby.id, {
        goalAchieved: true,
        title: "Second aggregation record"
      })
    );

    await expectAggregates(token, {
      hobbyCount: 1,
      recordCount: 2,
      stampCount: 2,
      postCount: 1,
      commentCount: 1
    });
  });

  it("returns the correct recent record relationship", async () => {
    const { token, hobby, record } =
      await setupActivity();

    const { dashboard } =
      await expectAggregates(token);

    expect(dashboard.recentRecords)
      .toHaveLength(1);

    const recent = dashboard.recentRecords[0]!;

    expect(String(recent.id))
      .toBe(String(record.id));

    expect(recent.title)
      .toBe(record.title);

    expect(String(recent.hobby.id))
      .toBe(String(hobby.id));

    expect(recent.hobby.name)
      .toBe(hobby.name);
  });

  it("returns a recent stamp belonging to the authenticated user", async () => {
    const { token } = await setupActivity();

    const { dashboard } =
      await expectAggregates(token);

    await assertSafeDatabase();

    const rows = await runtime
      .getDataSource()
      .query(
        "SELECT id FROM stamps WHERE user_id = ?",
        [userIdFromToken(token)]
      );

    expect(rows).toHaveLength(1);

    expect(dashboard.recentStamps)
      .toHaveLength(1);

    expect(String(dashboard.recentStamps[0]!.id))
      .toBe(String(rows[0].id));
  });

  it("orders recent records and stamps by creation time", async () => {
    const { token, hobby, record } =
      await setupActivity();

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const second = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Newer aggregation record"
      })
    );

    const { dashboard } =
      await expectAggregates(token);

    expect(dashboard.recentRecords.map(
      item => String(item.id)
    )).toEqual([
      String(second.id),
      String(record.id)
    ]);

    expect(dashboard.recentStamps)
      .toHaveLength(2);

    expect(Date.parse(
      dashboard.recentStamps[0]!.createdAt
    )).toBeGreaterThan(
      Date.parse(
        dashboard.recentStamps[1]!.createdAt
      )
    );
  });

  it("counts posts and comments independently", async () => {
    const { token, hobby, post } =
      await setupActivity();

    await createPost(
      token,
      postPayload(hobby.id)
    );

    await createComment(
      token,
      post.id,
      "Additional counted comment"
    );

    await expectAggregates(token, {
      postCount: 2,
      commentCount: 2
    });
  });

  it("isolates all aggregates between users", async () => {
    const { token, hobby } =
      await setupActivity();

    const other = await loginUser();

    await expectAggregates(other, {
      hobbyCount: 0,
      recordCount: 0,
      stampCount: 0,
      postCount: 0,
      commentCount: 0
    });

    await setPin(other, hobby.id, true);

    await createRecord(
      other,
      recordPayload(hobby.id)
    );

    await expectAggregates(other, {
      hobbyCount: 1,
      recordCount: 1,
      stampCount: 1,
      postCount: 0,
      commentCount: 0
    });

    await expectAggregates(token, {
      hobbyCount: 1,
      recordCount: 1,
      stampCount: 1,
      postCount: 1,
      commentCount: 1
    });
  });

  it("does not mix recent activities from different users", async () => {
    const { token, hobby, record } =
      await setupActivity();

    const other = await loginUser();

    const otherRecord = await createRecord(
      other,
      recordPayload(hobby.id)
    );

    const first = await getDashboard(token);
    const second = await getDashboard(other);

    expect(first.recentRecords.map(
      item => String(item.id)
    )).toEqual([String(record.id)]);

    expect(second.recentRecords.map(
      item => String(item.id)
    )).toEqual([String(otherRecord.id)]);

    expect(first.recentStamps)
      .toHaveLength(1);

    expect(second.recentStamps)
      .toHaveLength(1);

    expect(String(first.recentStamps[0]!.id))
      .not.toBe(
        String(second.recentStamps[0]!.id)
      );
  });

  it("attributes comments to the commenter rather than the post owner", async () => {
    const { token, post } =
      await setupActivity();

    const other = await loginUser();

    await createComment(
      other,
      post.id
    );

    await expectAggregates(token, {
      postCount: 1,
      commentCount: 1
    });

    await expectAggregates(other, {
      postCount: 0,
      commentCount: 1
    });
  });

  it("updates record and stamp counts after record deletion", async () => {
    const { token, record } =
      await setupActivity();

    const response = await runtime
      .createClient()
      .delete(
        "/api/hobby-records/" + record.id,
        {
          accessToken: token,
          idempotencyKey: randomUUID()
        }
      );

    expect(response.status).toBe(200);

    const { dashboard } =
      await expectAggregates(token, {
        recordCount: 0,
        stampCount: 0,
        hobbyCount: 1
      });

    expect(dashboard.recentRecords)
      .toEqual([]);

    expect(dashboard.recentStamps)
      .toEqual([]);
  });

  it("updates MyPage counts after comment deletion", async () => {
    const { token, post, comment } =
      await setupActivity();

    await deleteComment(
      token,
      post.id,
      comment.id
    );

    await expectAggregates(token, {
      postCount: 1,
      commentCount: 0
    });
  });

  it("updates both users' counts after post cascade deletion", async () => {
    const { token, post } =
      await setupActivity();

    const other = await loginUser();

    await createComment(
      other,
      post.id
    );

    await expectAggregates(other, {
      commentCount: 1
    });

    await deletePost(
      token,
      post.id
    );

    await expectAggregates(token, {
      postCount: 0,
      commentCount: 0,
      recordCount: 1,
      stampCount: 1
    });

    await expectAggregates(other, {
      postCount: 0,
      commentCount: 0
    });
  });

  it("rejects unauthenticated aggregate requests", async () => {
    for (const url of [
      "/api/dashboard",
      "/api/mypage"
    ]) {
      const response = await runtime
        .createClient()
        .get(url);

      expectPostError(response, 401);
    }
  });

  it("rejects invalid access tokens", async () => {
    for (const url of [
      "/api/dashboard",
      "/api/mypage"
    ]) {
      const response = await runtime
        .createClient()
        .get(url, {
          accessToken: "invalid.token.value"
        });

      expectPostError(response, 401);
    }
  });

  it("keeps repeated aggregate retrieval read-only", async () => {
    const { token } = await setupActivity();

    const before = await aggregationSnapshot();

    const first = await expectAggregates(token);

    for (let i = 0; i < 5; i++) {
      expect(await getDashboard(token))
        .toEqual(first.dashboard);

      expect(await getMyPage(token))
        .toEqual(first.mypage);
    }

    expect(await aggregationSnapshot())
      .toEqual(before);
  });

  it("preserves user isolation during concurrent aggregate retrieval", async () => {
    const { token } = await setupActivity();

    const other = await loginUser();

    const before = await aggregationSnapshot();

    const expectedFirst =
      await expectAggregates(token);

    const expectedSecond =
      await expectAggregates(other);

    const requests = Array.from(
      { length: 10 },
      (_, i) => {
        const selected =
          i % 2 === 0 ? token : other;

        return Promise.all([
          getDashboard(selected),
          getMyPage(selected)
        ]);
      }
    );

    const results = await Promise.all(
      requests
    );

    for (let i = 0; i < results.length; i++) {
      const expected = i % 2 === 0
        ? expectedFirst
        : expectedSecond;

      expect(results[i]).toEqual([
        expected.dashboard,
        expected.mypage
      ]);
    }

    expect(await aggregationSnapshot())
      .toEqual(before);
  });

  it("counts multiple records for one hobby only once in MyPage", async () => {
    const token = await loginUser();

    const hobby = await createHobby(
      "Distinct recorded hobby",
      null
    );

    await setPin(token, hobby.id, true);

    for (let i = 0; i < 3; i++) {
      await createRecord(
        token,
        recordPayload(hobby.id, {
          title: "Repeated hobby record " + i
        })
      );
    }

    const { dashboard, mypage } =
      await expectAggregates(token, {
        hobbyCount: 1,
        recordCount: 3,
        stampCount: 3
      });

    expect(dashboard.stats.hobbyCount)
      .toBe(1);

    expect(mypage.stats.hobbyCount)
      .toBe(1);
  });

  it("counts recorded hobbies independently of pin state", async () => {
    const token = await loginUser();

    const first = await createHobby(
      "First recorded hobby",
      null
    );

    const second = await createHobby(
      "Second recorded hobby",
      null
    );

    await setPin(token, first.id, true);

    await createRecord(
      token,
      recordPayload(first.id)
    );

    await createRecord(
      token,
      recordPayload(second.id)
    );

    const before = await expectAggregates(
      token,
      {
        hobbyCount: 1,
        recordCount: 2,
        stampCount: 2
      }
    );

    expect(before.dashboard.stats.hobbyCount)
      .toBe(1);

    expect(before.mypage.stats.hobbyCount)
      .toBe(2);

    await setPin(token, first.id, false);

    const after = await expectAggregates(
      token,
      {
        hobbyCount: 0,
        recordCount: 2,
        stampCount: 2
      }
    );

    expect(after.dashboard.stats.hobbyCount)
      .toBe(0);

    expect(after.mypage.stats.hobbyCount)
      .toBe(2);
  });

  it("removes a recorded hobby only after its last record is deleted", async () => {
    const { token, hobby, record } =
      await setupActivity();

    const second = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Remaining hobby record"
      })
    );

    for (const [id, expectedCount] of [
      [record.id, 1],
      [second.id, 0]
    ] as const) {
      const response = await runtime
        .createClient()
        .delete(
          "/api/hobby-records/" + id,
          {
            accessToken: token,
            idempotencyKey: randomUUID()
          }
        );

      expect(response.status).toBe(200);

      const { dashboard, mypage } =
        await expectAggregates(token, {
          hobbyCount: 1,
          recordCount: expectedCount,
          stampCount: expectedCount
        });

      expect(dashboard.stats.hobbyCount)
        .toBe(1);

      expect(mypage.stats.hobbyCount)
        .toBe(expectedCount);
    }
  });

});
