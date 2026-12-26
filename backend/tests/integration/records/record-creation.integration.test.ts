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

describe("Hobby record creation and persistence", () => {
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

  it("creates a hobby record and persists the response data", async () => {
    const hobby = await createHobby(
      "Record creation hobby",
      null
    );

    const token = await loginUser();

    const payload = recordPayload(hobby.id);

    await expectNoRecords();

    const data = await createRecord(token, payload);

    expect(data.title).toBe(payload.title);
    expect(data.content).toBe(payload.content);
    expect(data.goalAchieved).toBe(false);

    expect(String(data.activityDate).slice(0, 10))
      .toBe(payload.activityDate);

    expect(String(data.hobby.id))
      .toBe(String(hobby.id));

    expect(data.hobby.name).toBe(hobby.name);

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    const row = rows[0]!;

    expect(String(row.id)).toBe(String(data.id));

    expect(row.title).toBe(payload.title);

    expect(row.content).toBe(payload.content);

    expect(row.activityDate).toBe(payload.activityDate);

    expect(Number(row.goalAchieved)).toBe(0);

    expect(await countStamps()).toBe(1);
  });

  it("associates the record with the authenticated user and selected hobby", async () => {
    const hobby = await createHobby(
      "Record relation hobby",
      null
    );

    const token = await loginUser();

    const data = await createRecord(
      token,
      recordPayload(hobby.id)
    );

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    const row = rows[0]!;

    expect(String(row.user_id))
      .toBe(String(data.user.id));

    expect(String(row.hobby_id))
      .toBe(String(hobby.id));

    const myPage = await runtime.createClient().get(
      "/api/mypage",
      { accessToken: token }
    );

    expect(myPage.status).toBe(200);

    expect(JSON.stringify(myPage.body))
      .toContain(data.user.email);

    expect(data.user.email).toBeTruthy();

    expect(data.user.nickname).toBeTruthy();

    expect(data.user.password).toBeUndefined();

    expect(data.user.passwordHash).toBeUndefined();
  });

  it("persists an achieved goal as true", async () => {
    const hobby = await createHobby(
      "Achieved goal hobby",
      null
    );

    const token = await loginUser();

    const data = await createRecord(
      token,
      recordPayload(hobby.id, {
        goalAchieved: true
      })
    );

    expect(data.goalAchieved).toBe(true);

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    expect(Number(rows[0]!.goalAchieved)).toBe(1);

    expect(await countStamps()).toBe(1);
  });

  it("persists an unachieved goal as false", async () => {
    const hobby = await createHobby(
      "Unachieved goal hobby",
      null
    );

    const token = await loginUser();

    const data = await createRecord(
      token,
      recordPayload(hobby.id, {
        goalAchieved: false
      })
    );

    expect(data.goalAchieved).toBe(false);

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    expect(Number(rows[0]!.goalAchieved)).toBe(0);

    expect(await countStamps()).toBe(1);
  });

  it("defaults an omitted goal flag to false", async () => {
    const hobby = await createHobby(
      "Default goal hobby",
      null
    );

    const token = await loginUser();

    const {
      goalAchieved: omitted,
      ...payload
    } = recordPayload(hobby.id);

    expect(omitted).toBe(false);

    const data = await createRecord(token, payload);

    expect(data.goalAchieved).toBe(false);

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    expect(Number(rows[0]!.goalAchieved)).toBe(0);
  });

  it("creates independent records for the same hobby", async () => {
    const hobby = await createHobby(
      "Multiple activity hobby",
      null
    );

    const token = await loginUser();

    const first = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "First activity"
      })
    );

    const second = await createRecord(
      token,
      recordPayload(hobby.id, {
        title: "Second activity"
      })
    );

    expect(String(first.id))
      .not.toBe(String(second.id));

    const rows = await readRecords();

    expect(rows).toHaveLength(2);

    expect(rows.map(row => row.title)).toEqual([
      "First activity",
      "Second activity"
    ]);

    expect(
      new Set(rows.map(row => String(row.user_id))).size
    ).toBe(1);

    expect(
      rows.every(
        row => String(row.hobby_id) === String(hobby.id)
      )
    ).toBe(true);

    expect(await countStamps()).toBe(2);
  });

  it("creates separate records for different authenticated users", async () => {
    const hobby = await createHobby(
      "Shared activity hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    const first = await createRecord(
      tokenA,
      recordPayload(hobby.id, {
        title: "User A activity"
      })
    );

    const second = await createRecord(
      tokenB,
      recordPayload(hobby.id, {
        title: "User B activity"
      })
    );

    expect(String(first.user.id))
      .not.toBe(String(second.user.id));

    const rows = await readRecords();

    expect(rows).toHaveLength(2);

    expect(String(rows[0]!.user_id))
      .toBe(String(first.user.id));

    expect(String(rows[1]!.user_id))
      .toBe(String(second.user.id));

    expect(await countStamps()).toBe(2);
  });

  it("rejects creation for a nonexistent hobby", async () => {
    const hobby = await createHobby(
      "Removed activity hobby",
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

    expect(response.body.success).toBe(false);

    expect(response.body.code).toBe("HOBBY_NOT_FOUND");

    await expectNoRecords();
  });

  it("rejects unauthenticated record creation", async () => {
    const hobby = await createHobby(
      "Authentication record hobby",
      null
    );

    const response = await submitRecord(
      recordPayload(hobby.id)
    );

    expect(response.status).toBe(401);

    expect(response.body.success).toBe(false);

    await expectNoRecords();
  });

  it.each([
    "hobbyId",
    "title",
    "content",
    "activityDate"
  ])(
    "rejects creation without required field %s",
    async field => {
      const hobby = await createHobby(
        "Required field record hobby",
        null
      );

      const token = await loginUser();

      const payload: Record<string, unknown> =
        recordPayload(hobby.id);

      delete payload[field];

      const response = await submitRecord(
        payload,
        token
      );

      expect(response.status).toBe(400);

      expect(response.body.success).toBe(false);

      await expectNoRecords();
    }
  );

  it("rejects attempts to override the authenticated record owner", async () => {
    const hobby = await createHobby(
      "Forged owner record hobby",
      null
    );

    const tokenA = await loginUser();
    const tokenB = await loginUser();

    const control = await createRecord(
      tokenB,
      recordPayload(hobby.id, {
        title: "Owner control record"
      })
    );

    const before = await readRecords();

    const response = await submitRecord(
      recordPayload(hobby.id, {
        userId: control.user.id
      }),
      tokenA
    );

    expect(response.status).toBe(400);

    expect(response.body.success).toBe(false);

    expect(await readRecords()).toEqual(before);

    expect(await countStamps()).toBe(1);
  });

  it("recovers successfully after an invalid creation request", async () => {
    const hobby = await createHobby(
      "Record creation recovery hobby",
      null
    );

    const token = await loginUser();

    const rejected = await submitRecord(
      recordPayload(hobby.id, {
        title: ""
      }),
      token
    );

    expect(rejected.status).toBe(400);

    await expectNoRecords();

    const data = await createRecord(
      token,
      recordPayload(hobby.id)
    );

    const rows = await readRecords();

    expect(rows).toHaveLength(1);

    expect(String(rows[0]!.id))
      .toBe(String(data.id));

    expect(await countStamps()).toBe(1);
  });
});
