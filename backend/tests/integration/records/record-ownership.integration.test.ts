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

describe("Hobby record ownership and relationships", () => {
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


  const baseUrl = "/api/hobby-records";

  type RetrievedRecord = {
    id: number | string;
    title: string;
    content: string;
    activityDate: string;
    goalAchieved: boolean;
    hobby: {
      id: number | string;
      name: string;
    };
    createdAt: string;
    updatedAt: string;
  };

  async function requestRecords(
    suffix = "",
    token?: string
  ) {
    return runtime.createClient().get(
      baseUrl + suffix,
      token ? { accessToken: token } : {}
    );
  }

  async function getRecords(
    token: string,
    suffix = ""
  ): Promise<RetrievedRecord[]> {
    const response = await requestRecords(
      suffix,
      token
    );

    expect(response.status).toBe(200);

    expect(Array.isArray(response.body.data))
      .toBe(true);

    return response.body.data;
  }

  async function getRecord(
    token: string,
    id: number | string
  ): Promise<RetrievedRecord> {
    const response = await requestRecords(
      "/" + id,
      token
    );

    expect(response.status).toBe(200);

    expect(response.body.data).toBeDefined();

    expect(Array.isArray(response.body.data))
      .toBe(false);

    return response.body.data;
  }

  function expectRecordData(
    actual: RetrievedRecord,
    expected: RetrievedRecord
  ) {
    expect(String(actual.id))
      .toBe(String(expected.id));

    expect(actual.title).toBe(expected.title);

    expect(actual.content).toBe(expected.content);

    expect(
      String(actual.activityDate).slice(0, 10)
    ).toBe(
      String(expected.activityDate).slice(0, 10)
    );

    expect(actual.goalAchieved)
      .toBe(expected.goalAchieved);

    expect(String(actual.hobby.id))
      .toBe(String(expected.hobby.id));

    expect(actual.hobby.name)
      .toBe(expected.hobby.name);

    expect(
      Number.isFinite(Date.parse(actual.createdAt))
    ).toBe(true);

    expect(
      Number.isFinite(Date.parse(actual.updatedAt))
    ).toBe(true);
  }


  async function setupRecord(
    overrides: Record<string, unknown> = {}
  ) {
    const hobby = await createHobby(
      "Record mutation hobby",
      null
    );

    const token = await loginUser();

    const created = await createRecord(
      token,
      recordPayload(hobby.id, overrides)
    );

    const original = await getRecord(
      token,
      created.id
    );

    return {
      hobby,
      token,
      created,
      original
    };
  }

  async function requestUpdate(
    token: string,
    id: number | string,
    body: Record<string, unknown>
  ) {
    return runtime.createClient().patch(
      baseUrl + "/" + id,
      {
        accessToken: token,
        idempotencyKey: randomUUID(),
        body
      }
    );
  }

  async function requestDelete(
    token: string,
    id: number | string
  ) {
    return runtime.createClient().delete(
      baseUrl + "/" + id,
      {
        accessToken: token,
        idempotencyKey: randomUUID()
      }
    );
  }

  async function readStamps(): Promise<
    Record<string, unknown>[]
  > {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      "SELECT * FROM stamps ORDER BY id ASC"
    );
  }

  async function updateRecord(
    token: string,
    id: number | string,
    body: Record<string, unknown>
  ): Promise<RetrievedRecord> {
    const response = await requestUpdate(
      token,
      id,
      body
    );

    expect(response.status).toBe(200);

    expect(response.body.data).toBeDefined();

    expect(String(response.body.data.id))
      .toBe(String(id));

    const detail = await getRecord(token, id);

    expectRecordData(
      detail,
      response.body.data
    );

    return detail;
  }

  async function deleteRecord(
    token: string,
    id: number | string
  ) {
    const response = await requestDelete(
      token,
      id
    );

    expect(response.status).toBe(200);

    expect(String(response.body.data.id))
      .toBe(String(id));
  }

  function expectIdentityPreserved(
    before: RetrievedRecord,
    after: RetrievedRecord
  ) {
    expect(String(after.id))
      .toBe(String(before.id));

    expect(after.hobby).toEqual(before.hobby);

    expect(after.createdAt)
      .toBe(before.createdAt);
  }


  async function setupUsers() {
    const hobby = await createHobby(
      "Ownership shared hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    const recordA = await createRecord(
      tokenA,
      recordPayload(hobby.id, {
        title: "Private owner A record",
        content: "Private owner A content"
      })
    );

    const recordB = await createRecord(
      tokenB,
      recordPayload(hobby.id, {
        title: "Private owner B record",
        content: "Private owner B content",
        goalAchieved: true
      })
    );

    expect(String(recordA.user.id))
      .not.toBe(String(recordB.user.id));

    return {
      hobby,
      tokenA,
      tokenB,
      recordA,
      recordB
    };
  }

  async function snapshot() {
    return {
      records: await readRecords(),
      stamps: await readStamps()
    };
  }

  async function expectUnchanged(
    before: Awaited<ReturnType<typeof snapshot>>
  ) {
    expect(await snapshot()).toEqual(before);
  }

  function expectError(
    response: {
      status: number;
      body: any;
    },
    status: number,
    code: string
  ) {
    expect(response.status).toBe(status);

    expect(response.body.success).toBe(false);

    expect(response.body.code).toBe(code);

    expect(response.body.data).toBeUndefined();
  }

  async function readRelationships() {
    await assertSafeDatabase();

    const source = runtime.getDataSource();

    const metadata = source.getMetadata("Stamp");

    function relationColumn(property: string): string {
      const relation = metadata.relations.find(
        item => item.propertyName === property
      );

      const column = relation?.joinColumns[0];

      if (
        !column ||
        !/^[A-Za-z0-9_]+$/.test(column.databaseName)
      ) {
        throw new Error(
          "Missing or unsafe stamp relation: " + property
        );
      }

      return column.databaseName;
    }

    const recordColumn = relationColumn("record");
    const userColumn = relationColumn("user");
    const hobbyColumn = relationColumn("hobby");

    return source.query(
      "SELECT " +
      "s.id AS stampId, " +
      "s." + recordColumn + " AS stampRecordId, " +
      "s." + userColumn + " AS stampUserId, " +
      "s." + hobbyColumn + " AS stampHobbyId, " +
      "r.id AS recordId, " +
      "r.user_id AS recordUserId, " +
      "r.hobby_id AS recordHobbyId " +
      "FROM stamps s " +
      "LEFT JOIN hobby_records r " +
      "ON r.id = s." + recordColumn + " " +
      "ORDER BY s.id ASC"
    ) as Promise<Array<{
      stampId: number | string;
      stampRecordId: number | string;
      stampUserId: number | string;
      stampHobbyId: number | string;
      recordId: number | string | null;
      recordUserId: number | string | null;
      recordHobbyId: number | string | null;
    }>>;
  }

  async function expectValidRelationships(
    expectedCount: number
  ) {
    const rows = await readRelationships();

    expect(rows).toHaveLength(expectedCount);

    expect(await readRecords())
      .toHaveLength(expectedCount);

    const recordIds = new Set<string>();

    for (const row of rows) {
      expect(row.recordId).not.toBeNull();

      expect(row.recordUserId).not.toBeNull();

      expect(row.recordHobbyId).not.toBeNull();

      expect(String(row.stampRecordId))
        .toBe(String(row.recordId));

      expect(String(row.stampUserId))
        .toBe(String(row.recordUserId));

      expect(String(row.stampHobbyId))
        .toBe(String(row.recordHobbyId));

      recordIds.add(String(row.recordId));
    }

    expect(recordIds.size).toBe(expectedCount);
  }

  it("rejects cross-user record detail retrieval", async () => {
    const { tokenA, tokenB, recordA, recordB } =
      await setupUsers();

    const before = await snapshot();

    for (const [token, target] of [
      [tokenA, recordB],
      [tokenB, recordA]
    ] as const) {
      const response = await requestRecords(
        "/" + target.id,
        token
      );

      expectError(
        response,
        404,
        "HOBBY_RECORD_NOT_FOUND"
      );

      expect(JSON.stringify(response.body))
        .not.toContain(target.content);
    }

    await expectUnchanged(before);
  });

  it("rejects cross-user record title modification", async () => {
    const { tokenB, recordA } = await setupUsers();

    const before = await snapshot();

    const response = await requestUpdate(
      tokenB,
      recordA.id,
      { title: "Unauthorized title" }
    );

    expectError(response, 403, "FORBIDDEN");

    await expectUnchanged(before);
  });

  it("rejects cross-user goal modification", async () => {
    const { tokenB, recordA } = await setupUsers();

    const before = await snapshot();

    const response = await requestUpdate(
      tokenB,
      recordA.id,
      { goalAchieved: true }
    );

    expectError(response, 403, "FORBIDDEN");

    await expectUnchanged(before);

    await expectValidRelationships(2);
  });

  it("rejects cross-user record deletion", async () => {
    const { tokenB, recordA } = await setupUsers();

    const before = await snapshot();

    const response = await requestDelete(
      tokenB,
      recordA.id
    );

    expectError(response, 403, "FORBIDDEN");

    await expectUnchanged(before);

    await expectValidRelationships(2);
  });

  it("rejects ownership violations in both directions", async () => {
    const { tokenA, tokenB, recordA, recordB } =
      await setupUsers();

    const before = await snapshot();

    expectError(
      await requestUpdate(
        tokenA,
        recordB.id,
        { title: "Unauthorized reverse update" }
      ),
      403,
      "FORBIDDEN"
    );

    expectError(
      await requestDelete(tokenA, recordB.id),
      403,
      "FORBIDDEN"
    );

    expectError(
      await requestUpdate(
        tokenB,
        recordA.id,
        { content: "Unauthorized reverse content" }
      ),
      403,
      "FORBIDDEN"
    );

    expectError(
      await requestDelete(tokenB, recordA.id),
      403,
      "FORBIDDEN"
    );

    await expectUnchanged(before);
  });

  it("requires authentication for record modification", async () => {
    const { original } = await setupRecord();

    const before = await snapshot();

    const response = await runtime.createClient().patch(
      baseUrl + "/" + original.id,
      {
        idempotencyKey: randomUUID(),
        body: { title: "Anonymous update" }
      }
    );

    expect(response.status).toBe(401);

    expect(response.body.success).toBe(false);

    await expectUnchanged(before);
  });

  it("requires authentication for record deletion", async () => {
    const { original } = await setupRecord();

    const before = await snapshot();

    const response = await runtime.createClient().delete(
      baseUrl + "/" + original.id,
      {
        idempotencyKey: randomUUID()
      }
    );

    expect(response.status).toBe(401);

    expect(response.body.success).toBe(false);

    await expectUnchanged(before);
  });

  it.each([
    "userId",
    "user_id",
    "user",
    "hobbyId",
    "hobby_id",
    "hobby",
    "id"
  ])(
    "rejects immutable or unauthorized field %s",
    async field => {
      const {
        tokenA,
        recordA,
        recordB
      } = await setupUsers();

      const otherHobby = await createHobby(
        "Forbidden replacement hobby",
        null
      );

      const values: Record<string, unknown> = {
        userId: recordB.user.id,
        user_id: recordB.user.id,
        user: { id: recordB.user.id },
        hobbyId: Number(otherHobby.id),
        hobby_id: Number(otherHobby.id),
        hobby: { id: otherHobby.id },
        id: recordB.id
      };

      const before = await snapshot();

      const response = await requestUpdate(
        tokenA,
        recordA.id,
        {
          title: "Must not be partially saved",
          [field]: values[field]
        }
      );

      expectError(
        response,
        400,
        "VALIDATION_ERROR"
      );

      await expectUnchanged(before);
    }
  );

  it.each([
    "0",
    "-1",
    "1.5",
    "abc",
    "2147483648",
    "9007199254740992"
  ])(
    "rejects invalid mutation identifier %s",
    async id => {
      const { token } = await setupRecord();

      const before = await snapshot();

      expectError(
        await requestUpdate(
          token,
          id,
          { title: "Invalid identifier update" }
        ),
        400,
        "VALIDATION_ERROR"
      );

      expectError(
        await requestDelete(token, id),
        400,
        "VALIDATION_ERROR"
      );

      await expectUnchanged(before);
    }
  );

  it("maintains matching user hobby and record relationships", async () => {
    const {
      hobby,
      recordA,
      recordB
    } = await setupUsers();

    await expectValidRelationships(2);

    const rows = await readRelationships();

    for (const record of [recordA, recordB]) {
      const row = rows.find(
        item =>
          String(item.recordId) === String(record.id)
      );

      expect(row).toBeDefined();

      expect(String(row!.recordUserId))
        .toBe(String(record.user.id));

      expect(String(row!.recordHobbyId))
        .toBe(String(hobby.id));
    }
  });

  it("preserves relationships after an authorized update", async () => {
    const {
      tokenA,
      recordA,
      recordB
    } = await setupUsers();

    const before = await readRelationships();

    const otherBefore = await getRecord(
      tokenA,
      recordA.id
    );

    const updated = await updateRecord(
      tokenA,
      recordA.id,
      {
        title: "Authorized relationship update",
        goalAchieved: true
      }
    );

    expectIdentityPreserved(otherBefore, updated);

    expect(updated.goalAchieved).toBe(true);

    expect(await readRelationships())
      .toEqual(before);

    await expectValidRelationships(2);

    const rows = await readRecords();

    expect(
      rows.find(
        row => String(row.id) === String(recordB.id)
      )?.title
    ).toBe(recordB.title);
  });

  it("deletes only the authorized record relationship", async () => {
    const {
      tokenA,
      tokenB,
      recordA,
      recordB
    } = await setupUsers();

    const before = await readRelationships();

    await deleteRecord(tokenA, recordA.id);

    await expectValidRelationships(1);

    expect(await readRelationships()).toEqual(
      before.filter(
        row =>
          String(row.recordId) !== String(recordA.id)
      )
    );

    expect(await getRecords(tokenA)).toEqual([]);

    expectRecordData(
      await getRecord(tokenB, recordB.id),
      recordB
    );
  });

  it("allows legitimate owner operations after rejected attacks", async () => {
    const {
      tokenA,
      tokenB,
      recordA,
      recordB
    } = await setupUsers();

    const before = await snapshot();

    expectError(
      await requestUpdate(
        tokenB,
        recordA.id,
        { title: "Rejected attack" }
      ),
      403,
      "FORBIDDEN"
    );

    expectError(
      await requestDelete(tokenB, recordA.id),
      403,
      "FORBIDDEN"
    );

    await expectUnchanged(before);

    const updated = await updateRecord(
      tokenA,
      recordA.id,
      { title: "Authorized recovery" }
    );

    expect(updated.title)
      .toBe("Authorized recovery");

    await expectValidRelationships(2);

    await deleteRecord(tokenA, recordA.id);

    await expectValidRelationships(1);

    expectRecordData(
      await getRecord(tokenB, recordB.id),
      recordB
    );
  });
});
