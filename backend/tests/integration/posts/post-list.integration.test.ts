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

describe("Post list ordering and pagination contract", () => {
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

  it("returns an empty public post list", async () => {
    expect(await getPostList())
      .toEqual([]);

    expect(await readPosts())
      .toEqual([]);
  });

  it("returns a newly created post in the list", async () => {
    const { created } = await setupPost();

    const posts = await getPostList();

    expect(posts).toHaveLength(1);

    expect(String(posts[0]!.id))
      .toBe(String(created.id));

    expect(posts[0]!.title)
      .toBe(created.title);

    expect(posts[0]!.content)
      .toBe(created.content);

    await expectStoredPost(posts[0]!);
  });

  it("returns every independently created post exactly once", async () => {
    const { posts: created } =
      await setupMultiplePosts();

    const posts = await getPostList();

    expect(posts).toHaveLength(3);

    expect(postIds(posts))
      .toEqual(postIds(created));

    expect(new Set(postIds(posts)).size)
      .toBe(3);

    for (const post of posts) {
      await expectStoredPost(post);
    }
  });

  it("orders posts by descending creation time", async () => {
    const {
      token,
      hobby,
      created
    } = await setupPost();

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const second = await createPost(
      token,
      postPayload(hobby.id, {
        title: "A newer post"
      })
    );

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const third = await createPost(
      token,
      postPayload(hobby.id, {
        title: "Newest post"
      })
    );

    const posts = await getPostList();

    expect(posts.map(
      post => String(post.id)
    )).toEqual([
      String(third.id),
      String(second.id),
      String(created.id)
    ]);

    for (let i = 1; i < posts.length; i++) {
      expect(Date.parse(
        posts[i - 1]!.createdAt
      )).toBeGreaterThan(
        Date.parse(posts[i]!.createdAt)
      );
    }
  });

  it("returns posts from different authors", async () => {
    const {
      hobby,
      created
    } = await setupPost();

    const otherToken = await loginUser();

    const second = await createPost(
      otherToken,
      postPayload(hobby.id)
    );

    const posts = await getPostList();

    expect(postIds(posts))
      .toEqual(postIds([created, second]));

    expect(new Set(posts.map(
      post => String(post.user.id)
    )).size).toBe(2);

    for (const post of posts) {
      expectSafeAuthor(post);

      await expectStoredPost(post);
    }
  });

  it("returns posts from different hobbies", async () => {
    const {
      token,
      hobby,
      created
    } = await setupPost();

    const other = await createHobby(
      "Separate post list hobby",
      null
    );

    const second = await createPost(
      token,
      postPayload(other.id)
    );

    const posts = await getPostList();

    expect(postIds(posts))
      .toEqual(postIds([created, second]));

    expect(posts.map(
      post => post.hobby.name
    ).sort()).toEqual([
      hobby.name,
      other.name
    ].sort());
  });

  it("returns the same public posts to authenticated and anonymous clients", async () => {
    const {
      token
    } = await setupMultiplePosts();

    const otherToken = await loginUser();

    const anonymous = await getPostList();

    expect(postIds(
      await getPostList("", token)
    )).toEqual(postIds(anonymous));

    expect(postIds(
      await getPostList("", otherToken)
    )).toEqual(postIds(anonymous));
  });

  it("does not expose private author fields in the list", async () => {
    await setupMultiplePosts();

    const posts = await getPostList();

    for (const post of posts) {
      expectSafeAuthor(post);
    }

    const serialized = JSON.stringify(posts);

    expect(serialized)
      .not.toMatch(/"email"\s*:/i);

    expect(serialized)
      .not.toMatch(/"password(?:Hash|_hash)?"\s*:/i);

    expect(serialized)
      .not.toMatch(/"refreshToken"\s*:/i);
  });

  it("returns zero comment counts for new posts", async () => {
    await setupMultiplePosts();

    const posts = await getPostList();

    expect(posts).toHaveLength(3);

    for (const post of posts) {
      expect(post.commentCount)
        .toBe(0);
    }

    expect(await readCommentRows())
      .toEqual([]);
  });

  it("returns the correct comment count for a post", async () => {
    const { created } = await setupPost();

    await createCommentFixture(
      created,
      "First comment"
    );

    await createCommentFixture(
      created,
      "Second comment"
    );

    const posts = await getPostList();

    expect(posts).toHaveLength(1);

    expect(posts[0]!.commentCount)
      .toBe(2);

    expect(await readCommentRows())
      .toHaveLength(2);

    expect(
      (await getPost(created.id)).commentCount
    ).toBe(2);
  });

  it("aggregates comment counts separately for each post", async () => {
    const { posts: created } =
      await setupMultiplePosts();

    const first = created[0]!;
    const second = created[1]!;
    const third = created[2]!;

    await createCommentFixture(
      first,
      "First post comment one"
    );

    await createCommentFixture(
      first,
      "First post comment two"
    );

    await createCommentFixture(
      first,
      "First post comment three"
    );

    await createCommentFixture(
      second,
      "Second post comment"
    );

    const posts = await getPostList();

    const counts = new Map(
      posts.map(post => [
        String(post.id),
        post.commentCount
      ])
    );

    expect(counts.get(String(first.id)))
      .toBe(3);

    expect(counts.get(String(second.id)))
      .toBe(1);

    expect(counts.get(String(third.id)))
      .toBe(0);

    expect(await readCommentRows())
      .toHaveLength(4);
  });

  it("includes comments written by another user in the count", async () => {
    const {
      hobby,
      created
    } = await setupPost();

    const otherToken = await loginUser();

    const otherPost = await createPost(
      otherToken,
      postPayload(hobby.id)
    );

    await createCommentFixture(
      created,
      "Owner comment"
    );

    await createCommentFixture(
      created,
      "Other user comment",
      otherPost.user.id
    );

    const posts = await getPostList();

    const target = posts.find(
      post =>
        String(post.id) === String(created.id)
    );

    expect(target).toBeDefined();

    expect(target!.commentCount)
      .toBe(2);
  });

  it("returns consistent post data between list and detail", async () => {
    const { posts: created } =
      await setupMultiplePosts();

    await createCommentFixture(
      created[0]!,
      "List and detail comment"
    );

    const posts = await getPostList();

    for (const post of posts) {
      const detail = await getPost(
        post.id
      );

      expect(post).toEqual(detail);
    }
  });

  it("documents the current unpaginated page and limit contract", async () => {
    await setupMultiplePosts();

    const all = await getPostList();

    expect(all).toHaveLength(3);

    for (const suffix of [
      "?page=1&limit=1",
      "?page=2&limit=1",
      "?page=999&limit=1"
    ]) {
      const result = await getPostList(
        suffix
      );

      expect(postIds(result))
        .toEqual(postIds(all));
    }

    console.log(
      "KNOWN LIMITATION: Server pagination is not implemented"
    );
  });

  it("documents the current unsupported pagination query validation", async () => {
    await setupMultiplePosts();

    const all = await getPostList();

    for (const suffix of [
      "?page=0&limit=0",
      "?page=-1&limit=-1",
      "?page=abc&limit=abc",
      "?page=1&limit=999999"
    ]) {
      const result = await getPostList(
        suffix
      );

      expect(postIds(result))
        .toEqual(postIds(all));
    }

    console.log(
      "KNOWN LIMITATION: Pagination parameters are ignored"
    );
  });

  it("preserves the current default array response contract", async () => {
    await setupMultiplePosts();

    const response =
      await requestPostList();

    expect(response.status).toBe(200);

    expect(Array.isArray(response.body.data))
      .toBe(true);

    expect(response.body.data)
      .toHaveLength(3);

    expect(response.body.pagination)
      .toBeUndefined();
  });

  it("keeps repeated post list retrieval read-only", async () => {
    const { posts: created } =
      await setupMultiplePosts();

    await createCommentFixture(
      created[0]!,
      "Read-only verification comment"
    );

    const before = await postListSnapshot();

    const first = await getPostList();

    const canonical = (
      posts: RetrievedPost[]
    ) => [...posts].sort(
      (a, b) =>
        String(a.id).localeCompare(
          String(b.id)
        )
    );

    for (let i = 0; i < 5; i++) {
      expect(canonical(
        await getPostList()
      )).toEqual(canonical(first));
    }

    expect(await postListSnapshot())
      .toEqual(before);
  });
});
