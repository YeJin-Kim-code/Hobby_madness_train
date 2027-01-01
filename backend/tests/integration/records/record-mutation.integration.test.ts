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

describe("Hobby record mutation and integrity", () => {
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

  it("updates the title and preserves other fields", async () => {
    const { token, original } = await setupRecord();

    const stampsBefore = await readStamps();

    const updated = await updateRecord(
      token,
      original.id,
      { title: "Updated activity title" }
    );

    expectIdentityPreserved(original, updated);

    expect(updated.title)
      .toBe("Updated activity title");

    expect(updated.content)
      .toBe(original.content);

    expect(updated.activityDate)
      .toBe(original.activityDate);

    expect(updated.goalAchieved)
      .toBe(original.goalAchieved);

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    expect(rows[0]!.title)
      .toBe("Updated activity title");

    expect(await readStamps())
      .toEqual(stampsBefore);
  });

  it("updates the content without changing the title", async () => {
    const { token, original } = await setupRecord();

    const updated = await updateRecord(
      token,
      original.id,
      { content: "Updated activity content" }
    );

    expectIdentityPreserved(original, updated);

    expect(updated.content)
      .toBe("Updated activity content");

    expect(updated.title)
      .toBe(original.title);

    expect(updated.activityDate)
      .toBe(original.activityDate);

    expect(updated.goalAchieved)
      .toBe(original.goalAchieved);

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    expect(rows[0]!.content)
      .toBe("Updated activity content");
  });

  it("updates the activity date", async () => {
    const { token, original } = await setupRecord();

    const updated = await updateRecord(
      token,
      original.id,
      { activityDate: "2026-11-20" }
    );

    expectIdentityPreserved(original, updated);

    expect(String(updated.activityDate).slice(0, 10))
      .toBe("2026-11-20");

    expect(updated.title)
      .toBe(original.title);

    expect(updated.content)
      .toBe(original.content);

    expect(updated.goalAchieved)
      .toBe(original.goalAchieved);

    const rows = await readRecords();

    expect(rows[0]!.activityDate)
      .toBe("2026-11-20");
  });

  it("updates an unachieved goal to achieved", async () => {
    const { token, original } = await setupRecord({
      goalAchieved: false
    });

    const stampsBefore = await readStamps();

    expect(stampsBefore).toHaveLength(1);

    const updated = await updateRecord(
      token,
      original.id,
      { goalAchieved: true }
    );

    expectIdentityPreserved(original, updated);

    expect(updated.goalAchieved).toBe(true);

    const rows = await readRecords();

    expect(Number(rows[0]!.goalAchieved))
      .toBe(1);

    const stampsAfter = await readStamps();

    expect(stampsAfter).toHaveLength(1);

    expect(String(stampsAfter[0]!.id))
      .toBe(String(stampsBefore[0]!.id));
  });

  it("updates an achieved goal to unachieved", async () => {
    const { token, original } = await setupRecord({
      goalAchieved: true
    });

    const stampsBefore = await readStamps();

    const updated = await updateRecord(
      token,
      original.id,
      { goalAchieved: false }
    );

    expectIdentityPreserved(original, updated);

    expect(updated.goalAchieved).toBe(false);

    const rows = await readRecords();

    expect(Number(rows[0]!.goalAchieved))
      .toBe(0);

    const stampsAfter = await readStamps();

    expect(stampsAfter).toHaveLength(1);

    expect(String(stampsAfter[0]!.id))
      .toBe(String(stampsBefore[0]!.id));
  });

  it("updates all mutable fields together", async () => {
    const { token, original } = await setupRecord();

    const before = await readRecords();

    const changes = {
      title: "Complete record update",
      content: "All mutable fields updated",
      activityDate: "2026-11-25",
      goalAchieved: true
    };

    const updated = await updateRecord(
      token,
      original.id,
      changes
    );

    expectIdentityPreserved(original, updated);

    expect(updated.title).toBe(changes.title);

    expect(updated.content).toBe(changes.content);

    expect(String(updated.activityDate).slice(0, 10))
      .toBe(changes.activityDate);

    expect(updated.goalAchieved).toBe(true);

    const after = await readRecords();

    expect(after).toHaveLength(1);

    expect(after[0]).toEqual({
      ...before[0],
      title: changes.title,
      content: changes.content,
      activityDate: changes.activityDate,
      goalAchieved: after[0]!.goalAchieved
    });

    expect(Number(after[0]!.goalAchieved))
      .toBe(1);

    expect(await countStamps()).toBe(1);
  });

  it("preserves identity and increases the update timestamp", async () => {
    const { token, original } = await setupRecord();

    const before = await readRecords();

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const updated = await updateRecord(
      token,
      original.id,
      { title: "Timestamp verification update" }
    );

    expectIdentityPreserved(original, updated);

    expect(Date.parse(updated.updatedAt))
      .toBeGreaterThan(
        Date.parse(original.updatedAt)
      );

    const after = await readRecords();

    expect(after).toHaveLength(1);

    expect(String(after[0]!.user_id))
      .toBe(String(before[0]!.user_id));

    expect(String(after[0]!.hobby_id))
      .toBe(String(before[0]!.hobby_id));

    expect(String(after[0]!.id))
      .toBe(String(before[0]!.id));
  });

  it("preserves one stamp during repeated goal changes", async () => {
    const { token, original } = await setupRecord();

    const stampsBefore = await readStamps();

    expect(stampsBefore).toHaveLength(1);

    for (const goalAchieved of [
      true,
      false,
      true,
      true,
      false
    ]) {
      const updated = await updateRecord(
        token,
        original.id,
        { goalAchieved }
      );

      expect(updated.goalAchieved)
        .toBe(goalAchieved);

      const stamps = await readStamps();

      expect(stamps).toHaveLength(1);

      expect(String(stamps[0]!.id))
        .toBe(String(stampsBefore[0]!.id));
    }

    expect(await readRecords()).toHaveLength(1);
  });

  it("rejects an empty update without modifying data", async () => {
    const { token, original } = await setupRecord();

    const before = await readRecords();

    const stampsBefore = await readStamps();

    const response = await requestUpdate(
      token,
      original.id,
      {}
    );

    expect(response.status).toBe(400);

    expect(response.body.success).toBe(false);

    expect(response.body.code)
      .toBe("VALIDATION_ERROR");

    expect(await readRecords()).toEqual(before);

    expect(await readStamps())
      .toEqual(stampsBefore);
  });

  it("rejects invalid update fields without partial changes", async () => {
    const { token, original } = await setupRecord();

    const before = await readRecords();

    const stampsBefore = await readStamps();

    for (const body of [
      { title: "" },
      { content: "" },
      { activityDate: "invalid-date" },
      { goalAchieved: "true" },
      {
        title: "Must not be saved",
        goalAchieved: "invalid"
      }
    ]) {
      const response = await requestUpdate(
        token,
        original.id,
        body
      );

      expect(response.status).toBe(400);

      expect(response.body.success).toBe(false);

      expect(await readRecords()).toEqual(before);

      expect(await readStamps())
        .toEqual(stampsBefore);
    }
  });

  it("deletes the selected record and its stamp", async () => {
    const { token, original } = await setupRecord();

    expect(await readRecords()).toHaveLength(1);

    expect(await countStamps()).toBe(1);

    await deleteRecord(token, original.id);

    expect(await readRecords()).toEqual([]);

    expect(await countStamps()).toBe(0);
  });

  it("returns 404 when retrieving a deleted record", async () => {
    const { token, original } = await setupRecord();

    await deleteRecord(token, original.id);

    const response = await requestRecords(
      "/" + original.id,
      token
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);

    expect(response.body.code)
      .toBe("HOBBY_RECORD_NOT_FOUND");

    expect(response.body.data).toBeUndefined();
  });

  it("removes deleted records from personal and filtered lists", async () => {
    const { token, original, hobby } =
      await setupRecord();

    await deleteRecord(token, original.id);

    expect(await getRecords(token))
      .toEqual([]);

    expect(
      await getRecords(
        token,
        "/hobby/" + hobby.id
      )
    ).toEqual([]);

    expect(await countStamps()).toBe(0);
  });

  it("preserves unrelated records and stamps during deletion", async () => {
    const { token, original, hobby } =
      await setupRecord();

    const second = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Preserved second record"
      })
    );

    const tokenB = await loginUser();

    const third = await createRecord(
      tokenB,
      recordPayload(hobby.id, {
        title: "Preserved other user record"
      })
    );

    const before = await readRecords();

    expect(before).toHaveLength(3);

    expect(await countStamps()).toBe(3);

    await deleteRecord(token, original.id);

    const after = await readRecords();

    expect(after).toEqual(
      before.filter(
        row => String(row.id) !== String(original.id)
      )
    );

    expect(await countStamps()).toBe(2);

    const own = await getRecords(token);

    const other = await getRecords(tokenB);

    expect(own).toHaveLength(1);
    expect(other).toHaveLength(1);

    expectRecordData(own[0]!, second);

    expectRecordData(other[0]!, third);
  });

  it("returns 404 when updating a nonexistent record", async () => {
    const token = await loginUser();

    expect(await readRecords()).toEqual([]);

    const response = await requestUpdate(
      token,
      1,
      { title: "Missing record update" }
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);

    expect(response.body.code)
      .toBe("HOBBY_RECORD_NOT_FOUND");

    await expectNoRecords();
  });

  it("returns 404 when deleting a nonexistent record", async () => {
    const token = await loginUser();

    expect(await readRecords()).toEqual([]);

    const response = await requestDelete(
      token,
      1
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);

    expect(response.body.code)
      .toBe("HOBBY_RECORD_NOT_FOUND");

    await expectNoRecords();
  });

  it("rejects repeated deletion with a new idempotency key", async () => {
    const { token, original } = await setupRecord();

    await deleteRecord(token, original.id);

    const response = await requestDelete(
      token,
      original.id
    );

    expect(response.status).toBe(404);

    expect(response.body.code)
      .toBe("HOBBY_RECORD_NOT_FOUND");

    await expectNoRecords();
  });

  it("allows new record creation after update and deletion", async () => {
    const { token, original, hobby } =
      await setupRecord();

    await updateRecord(
      token,
      original.id,
      { title: "Before deletion" }
    );

    await deleteRecord(token, original.id);

    const replacement = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Replacement activity"
      })
    );

    expect(String(replacement.id))
      .not.toBe(String(original.id));

    const rows = await getRecords(token);

    expect(rows).toHaveLength(1);

    expectRecordData(rows[0]!, replacement);

    expect(await countStamps()).toBe(1);
  });
});
