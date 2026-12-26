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

describe("Hobby record retrieval and isolation", () => {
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

  it("returns an empty list for a user without records", async () => {
    const token = await loginUser();

    expect(await getRecords(token)).toEqual([]);

    expect(await readRecords()).toEqual([]);

    expect(await countStamps()).toBe(0);
  });

  it("returns a newly created record in the personal list", async () => {
    const hobby = await createHobby(
      "Record list hobby",
      null
    );

    const token = await loginUser();

    const created = await createRecord(
      token,
      recordPayload(hobby.id)
    );

    const rows = await getRecords(token);

    expect(rows).toHaveLength(1);

    expectRecordData(rows[0]!, created);
  });

  it("returns all personal records across multiple hobbies", async () => {
    const first = await createHobby(
      "First list hobby",
      null
    );

    const second = await createHobby(
      "Second list hobby",
      null
    );

    const token = await loginUser();

    const created = [
      await createRecord(
        token,
        recordPayload(first.id, {
          title: "First activity"
        })
      ),
      await createRecord(
        token,
        recordPayload(second.id, {
          title: "Second activity"
        })
      ),
      await createRecord(
        token,
        recordPayload(first.id, {
          title: "Third activity"
        })
      )
    ];

    const rows = await getRecords(token);

    expect(rows).toHaveLength(3);

    for (const expected of created) {
      const actual = rows.find(
        row => String(row.id) === String(expected.id)
      );

      expect(actual).toBeDefined();

      expectRecordData(actual!, expected);
    }
  });

  it("orders records by creation time descending", async () => {
    const hobby = await createHobby(
      "Chronological list hobby",
      null
    );

    const token = await loginUser();

    const first = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Older creation",
        activityDate: "2026-12-02"
      })
    );

    await new Promise<void>(resolve => {
      setTimeout(resolve, 1100);
    });

    const second = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Newer creation",
        activityDate: "2026-12-01"
      })
    );

    const rows = await getRecords(token);

    expect(rows).toHaveLength(2);

    expect(rows.map(row => String(row.id)))
      .toEqual([
        String(second.id),
        String(first.id)
      ]);

    expect(Date.parse(rows[0]!.createdAt))
      .toBeGreaterThan(
        Date.parse(rows[1]!.createdAt)
      );
  });

  it("returns only records matching the selected hobby", async () => {
    const first = await createHobby(
      "Filtered hobby A",
      null
    );

    const second = await createHobby(
      "Filtered hobby B",
      null
    );

    const token = await loginUser();

    const target = await createRecord(
      token,
      recordPayload(first.id)
    );

    await createRecord(
      token,
      recordPayload(second.id)
    );

    const rows = await getRecords(
      token,
      "/hobby/" + first.id
    );

    expect(rows).toHaveLength(1);

    expectRecordData(rows[0]!, target);
  });

  it("returns an empty filtered list for a hobby without records", async () => {
    const first = await createHobby(
      "Empty filtered hobby",
      null
    );

    const second = await createHobby(
      "Populated filtered hobby",
      null
    );

    const token = await loginUser();

    await createRecord(
      token,
      recordPayload(second.id)
    );

    expect(
      await getRecords(
        token,
        "/hobby/" + first.id
      )
    ).toEqual([]);
  });

  it("returns an empty filtered list for a nonexistent hobby", async () => {
    const hobby = await createHobby(
      "Removed filter hobby",
      null
    );

    await assertSafeDatabase();

    expect(
      (await repository().delete({
        id: hobby.id
      })).affected
    ).toBe(1);

    const token = await loginUser();

    expect(
      await getRecords(
        token,
        "/hobby/" + hobby.id
      )
    ).toEqual([]);
  });

  it("returns accurate details for an owned record", async () => {
    const hobby = await createHobby(
      "Record detail hobby",
      null
    );

    const token = await loginUser();

    const created = await createRecord(
      token,
      recordPayload(hobby.id, {
        goalAchieved: true
      })
    );

    const detail = await getRecord(
      token,
      created.id
    );

    expectRecordData(detail, created);

    expect(detail.goalAchieved).toBe(true);

    const stored = await readRecords();

    expect(stored).toHaveLength(1);

    expect(String(stored[0]!.id))
      .toBe(String(detail.id));

    expect(stored[0]!.title)
      .toBe(detail.title);

    expect(stored[0]!.content)
      .toBe(detail.content);
  });

  it("isolates personal record lists across users", async () => {
    const hobby = await createHobby(
      "Shared retrieval hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    const first = await createRecord(
      tokenA,
      recordPayload(hobby.id, {
        title: "Private record A"
      })
    );

    const second = await createRecord(
      tokenB,
      recordPayload(hobby.id, {
        title: "Private record B"
      })
    );

    const rowsA = await getRecords(tokenA);
    const rowsB = await getRecords(tokenB);

    expect(rowsA).toHaveLength(1);
    expect(rowsB).toHaveLength(1);

    expectRecordData(rowsA[0]!, first);
    expectRecordData(rowsB[0]!, second);

    expect(JSON.stringify(rowsA))
      .not.toContain("Private record B");

    expect(JSON.stringify(rowsB))
      .not.toContain("Private record A");
  });

  it("isolates hobby-filtered records across users", async () => {
    const hobby = await createHobby(
      "Shared filtered privacy hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    const first = await createRecord(
      tokenA,
      recordPayload(hobby.id, {
        title: "Filtered private A"
      })
    );

    const second = await createRecord(
      tokenB,
      recordPayload(hobby.id, {
        title: "Filtered private B"
      })
    );

    const suffix = "/hobby/" + hobby.id;

    const rowsA = await getRecords(tokenA, suffix);
    const rowsB = await getRecords(tokenB, suffix);

    expect(rowsA).toHaveLength(1);
    expect(rowsB).toHaveLength(1);

    expectRecordData(rowsA[0]!, first);
    expectRecordData(rowsB[0]!, second);
  });

  it("returns 404 for another user's record detail", async () => {
    const hobby = await createHobby(
      "Private detail hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    const created = await createRecord(
      tokenA,
      recordPayload(hobby.id, {
        title: "Private detail content"
      })
    );

    const before = await readRecords();

    const response = await requestRecords(
      "/" + created.id,
      tokenB
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);

    expect(response.body.code)
      .toBe("HOBBY_RECORD_NOT_FOUND");

    expect(response.body.data).toBeUndefined();

    expect(JSON.stringify(response.body))
      .not.toContain("Private detail content");

    expect(await readRecords()).toEqual(before);

    expectRecordData(
      await getRecord(tokenA, created.id),
      created
    );
  });

  it("returns 404 for a missing record", async () => {
    const token = await loginUser();

    expect(await readRecords()).toEqual([]);

    const response = await requestRecords(
      "/1",
      token
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);

    expect(response.body.code)
      .toBe("HOBBY_RECORD_NOT_FOUND");

    expect(response.body.data).toBeUndefined();
  });

  it("requires authentication for all three retrieval endpoints", async () => {
    const hobby = await createHobby(
      "Protected retrieval hobby",
      null
    );

    const token = await loginUser();

    const created = await createRecord(
      token,
      recordPayload(hobby.id)
    );

    for (const suffix of [
      "",
      "/hobby/" + hobby.id,
      "/" + created.id
    ]) {
      const response = await requestRecords(suffix);

      expect(response.status).toBe(401);

      expect(response.body.success).toBe(false);

      expect(response.body.data).toBeUndefined();
    }
  });

  it("rejects invalid detail and hobby filter identifiers", async () => {
    const token = await loginUser();

    for (const id of [
      "0",
      "-1",
      "1.5",
      "abc",
      "9007199254740992"
    ]) {
      for (const suffix of [
        "/" + id,
        "/hobby/" + id
      ]) {
        const response = await requestRecords(
          suffix,
          token
        );

        expect(response.status).toBe(400);

        expect(response.body.success).toBe(false);

        expect(response.body.data).toBeUndefined();
      }
    }

    expect(await readRecords()).toEqual([]);
  });

  it("preserves record and stamp data during repeated retrieval", async () => {
    const hobby = await createHobby(
      "Read-only integrity hobby",
      null
    );

    const token = await loginUser();

    const created = await createRecord(
      token,
      recordPayload(hobby.id)
    );

    const before = await readRecords();

    const stampCount = await countStamps();

    const expectedFields = [
      "activityDate",
      "content",
      "createdAt",
      "goalAchieved",
      "hobby",
      "id",
      "title",
      "updatedAt"
    ];

    for (let i = 0; i < 3; i++) {
      const rows = await getRecords(token);

      expect(rows).toHaveLength(1);

      const filtered = await getRecords(
        token,
        "/hobby/" + hobby.id
      );

      expect(filtered).toHaveLength(1);

      const detail = await getRecord(
        token,
        created.id
      );

      for (const record of [
        rows[0]!,
        filtered[0]!,
        detail
      ]) {
        expect(Object.keys(record).sort())
          .toEqual(expectedFields);

        expect(Object.keys(record.hobby).sort())
          .toEqual(["id", "name"]);

        expectRecordData(record, created);
      }

      expect(rows[0]).toEqual(detail);

      expect(filtered[0]).toEqual(detail);
    }

    expect(await readRecords()).toEqual(before);

    expect(await countStamps()).toBe(stampCount);
  });
});
