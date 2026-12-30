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

describe("Stamp issuance and duplicate prevention", () => {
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


  async function stampColumns() {
    await assertSafeDatabase();

    const metadata =
      runtime.getDataSource().getMetadata("Stamp");

    function safeName(name: string | undefined) {
      if (!name || !/^[A-Za-z0-9_]+$/.test(name)) {
        throw new Error("Unsafe stamp column metadata");
      }

      return name;
    }

    function relationName(property: string) {
      return safeName(
        metadata.relations.find(
          item => item.propertyName === property
        )?.joinColumns[0]?.databaseName
      );
    }

    const typeColumn = metadata.columns.find(
      item => item.propertyName === "stampType"
    );

    return {
      type: safeName(typeColumn?.databaseName),
      record: relationName("record"),
      user: relationName("user"),
      hobby: relationName("hobby")
    };
  }

  async function stampTypes() {
    await assertSafeDatabase();

    const metadata =
      runtime.getDataSource().getMetadata("Stamp");

    const values = metadata.columns.find(
      item => item.propertyName === "stampType"
    )?.enum;

    if (!values || values.length !== 2) {
      throw new Error("Unexpected stamp enum metadata");
    }

    const normal = values.find(
      value =>
        String(value).toUpperCase() === "RECORD_CREATED"
    );

    const achieved = values.find(
      value =>
        String(value).toUpperCase() === "GOAL_ACHIEVED"
    );

    if (normal === undefined || achieved === undefined) {
      throw new Error("Expected stamp enum values missing");
    }

    expect(normal).not.toBe(achieved);

    return { normal, achieved };
  }

  async function expectStamp(
    recordId: number | string,
    goalAchieved: boolean
  ) {
    const columns = await stampColumns();
    const types = await stampTypes();

    const stamps = await readStamps();

    const matches = stamps.filter(
      row =>
        String(row[columns.record]) === String(recordId)
    );

    expect(matches).toHaveLength(1);

    const stamp = matches[0]!;

    expect(stamp[columns.type]).toBe(
      goalAchieved ? types.achieved : types.normal
    );

    const records = await readRecords();

    const record = records.find(
      row => String(row.id) === String(recordId)
    );

    expect(record).toBeDefined();

    expect(Number(record!.goalAchieved))
      .toBe(goalAchieved ? 1 : 0);

    expect(String(stamp[columns.user]))
      .toBe(String(record!.user_id));

    expect(String(stamp[columns.hobby]))
      .toBe(String(record!.hobby_id));

    return stamp;
  }

  it("issues a RECORD_CREATED stamp for an ordinary record", async () => {
    const { created } = await setupRecord({
      goalAchieved: false
    });

    await expectStamp(created.id, false);

    expect(await countStamps()).toBe(1);

    await expectValidRelationships(1);
  });

  it("issues a GOAL_ACHIEVED stamp for an achieved goal", async () => {
    const { created } = await setupRecord({
      goalAchieved: true
    });

    await expectStamp(created.id, true);

    expect(await countStamps()).toBe(1);

    await expectValidRelationships(1);
  });

  it("issues a normal stamp when the goal flag is omitted", async () => {
    const hobby = await createHobby(
      "Default stamp hobby",
      null
    );

    const token = await loginUser();

    const {
      goalAchieved: omitted,
      ...payload
    } = recordPayload(hobby.id);

    expect(omitted).toBe(false);

    const created = await createRecord(
      token,
      payload
    );

    await expectStamp(created.id, false);

    expect(await countStamps()).toBe(1);
  });

  it("upgrades the existing stamp when a goal becomes achieved", async () => {
    const { token, created } = await setupRecord();

    const before = await expectStamp(
      created.id,
      false
    );

    await updateRecord(
      token,
      created.id,
      { goalAchieved: true }
    );

    const after = await expectStamp(
      created.id,
      true
    );

    expect(String(after.id))
      .toBe(String(before.id));

    expect(await countStamps()).toBe(1);
  });

  it("downgrades the existing stamp when achievement is removed", async () => {
    const { token, created } = await setupRecord({
      goalAchieved: true
    });

    const before = await expectStamp(
      created.id,
      true
    );

    await updateRecord(
      token,
      created.id,
      { goalAchieved: false }
    );

    const after = await expectStamp(
      created.id,
      false
    );

    expect(String(after.id))
      .toBe(String(before.id));

    expect(await countStamps()).toBe(1);
  });

  it("preserves the stamp during unrelated record updates", async () => {
    const { token, created } = await setupRecord({
      goalAchieved: true
    });

    const before = await readStamps();

    for (const body of [
      { title: "Updated stamp record title" },
      { content: "Updated stamp record content" },
      { activityDate: "2026-11-20" }
    ]) {
      await updateRecord(
        token,
        created.id,
        body
      );

      await expectStamp(created.id, true);

      expect(await readStamps())
        .toEqual(before);
    }
  });

  it("does not duplicate stamps during repeated goal transitions", async () => {
    const { token, created } = await setupRecord();

    const original = await expectStamp(
      created.id,
      false
    );

    for (const goalAchieved of [
      true,
      true,
      false,
      false,
      true,
      false
    ]) {
      await updateRecord(
        token,
        created.id,
        { goalAchieved }
      );

      const stamp = await expectStamp(
        created.id,
        goalAchieved
      );

      expect(String(stamp.id))
        .toBe(String(original.id));

      expect(await countStamps()).toBe(1);
    }

    await expectValidRelationships(1);
  });

  it("issues independent stamps for separate records of the same hobby", async () => {
    const { token, hobby, created } =
      await setupRecord();

    const second = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Second stamp activity",
        goalAchieved: true
      })
    );

    const firstStamp = await expectStamp(
      created.id,
      false
    );

    const secondStamp = await expectStamp(
      second.id,
      true
    );

    expect(String(firstStamp.id))
      .not.toBe(String(secondStamp.id));

    await expectValidRelationships(2);
  });

  it("isolates stamps across different users", async () => {
    const { recordA, recordB } =
      await setupUsers();

    const first = await expectStamp(
      recordA.id,
      false
    );

    const second = await expectStamp(
      recordB.id,
      true
    );

    const columns = await stampColumns();

    expect(String(first[columns.user]))
      .not.toBe(String(second[columns.user]));

    expect(String(first[columns.hobby]))
      .toBe(String(second[columns.hobby]));

    await expectValidRelationships(2);
  });

  it("does not issue another stamp when creation is replayed with the same key", async () => {
    const hobby = await createHobby(
      "Replay stamp hobby",
      null
    );

    const token = await loginUser();

    const body = recordPayload(hobby.id, {
      goalAchieved: true
    });

    const key = randomUUID();

    const first = await runtime.createClient().post(
      baseUrl,
      {
        accessToken: token,
        idempotencyKey: key,
        body
      }
    );

    expect(first.status).toBe(201);

    const before = await snapshot();

    await expectStamp(first.body.data.id, true);

    for (let i = 0; i < 3; i++) {
      const replay = await runtime.createClient().post(
        baseUrl,
        {
          accessToken: token,
          idempotencyKey: key,
          body
        }
      );

      expect(replay.status).toBe(201);

      expect(replay.body)
        .toEqual(first.body);

      await expectUnchanged(before);
    }

    await expectValidRelationships(1);
  });

  it("allows separate records when identical payloads use different keys", async () => {
    const hobby = await createHobby(
      "Independent request stamp hobby",
      null
    );

    const token = await loginUser();

    const payload = recordPayload(hobby.id);

    const first = await createRecord(
      token,
      payload
    );

    const second = await createRecord(
      token,
      payload
    );

    expect(String(first.id))
      .not.toBe(String(second.id));

    await expectStamp(first.id, false);

    await expectStamp(second.id, false);

    await expectValidRelationships(2);
  });

  it("enforces the database unique record stamp constraint", async () => {
    const { created } = await setupRecord();

    const original = await expectStamp(
      created.id,
      false
    );

    const columns = await stampColumns();

    const before = await snapshot();

    await assertSafeDatabase();

    const result = await runtime.getDataSource().query(
      "INSERT INTO stamps (" +
      columns.user + ", " +
      columns.hobby + ", " +
      columns.record + ", " +
      columns.type + ") VALUES (?, ?, ?, ?)",
      [
        original[columns.user],
        original[columns.hobby],
        original[columns.record],
        original[columns.type]
      ]
    ).then(
      () => ({ rejected: false as const }),
      error => ({ rejected: true as const, error })
    );

    expect(result.rejected).toBe(true);

    if (!result.rejected) {
      throw new Error("Duplicate stamp accepted");
    }

    expect(result.error?.driverError?.code)
      .toBe("ER_DUP_ENTRY");

    await expectUnchanged(before);

    await expectValidRelationships(1);
  });

  it("does not issue stamps for invalid record requests", async () => {
    const hobby = await createHobby(
      "Invalid stamp request hobby",
      null
    );

    const token = await loginUser();

    for (const changes of [
      { title: "" },
      { content: "" },
      { activityDate: "invalid-date" },
      { goalAchieved: "true" }
    ]) {
      const response = await submitRecord(
        recordPayload(hobby.id, changes),
        token
      );

      expect(response.status).toBe(400);

      await expectNoRecords();
    }
  });

  it("does not issue stamps for a nonexistent hobby", async () => {
    const hobby = await createHobby(
      "Removed stamp hobby",
      null
    );

    await assertSafeDatabase();

    expect(
      (await repository().delete({
        id: hobby.id
      })).affected
    ).toBe(1);

    const token = await loginUser();

    const response = await submitRecord(
      recordPayload(hobby.id),
      token
    );

    expect(response.status).toBe(404);

    expect(response.body.code)
      .toBe("HOBBY_NOT_FOUND");

    await expectNoRecords();
  });

  it("does not issue stamps for unauthenticated requests", async () => {
    const hobby = await createHobby(
      "Protected stamp issuance hobby",
      null
    );

    const response = await submitRecord(
      recordPayload(hobby.id)
    );

    expect(response.status).toBe(401);

    await expectNoRecords();
  });

  it("preserves stamp type consistency during concurrent goal updates", async () => {
    const { token, created } = await setupRecord();

    const original = await expectStamp(
      created.id,
      false
    );

    const responses = await Promise.all(
      [true, false, true, false, true].map(
        goalAchieved =>
          requestUpdate(
            token,
            created.id,
            { goalAchieved }
          )
      )
    );

    for (const response of responses) {
      expect(response.status).toBe(200);
    }

    const detail = await getRecord(
      token,
      created.id
    );

    expect(typeof detail.goalAchieved)
      .toBe("boolean");

    const finalStamp = await expectStamp(
      created.id,
      detail.goalAchieved
    );

    expect(String(finalStamp.id))
      .toBe(String(original.id));

    await expectValidRelationships(1);
  });
});
