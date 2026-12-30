import { getAllowedTestDatabaseAccounts } from "../../setup/test-db-safety.setup";
import { loadTestEnvironment } from "../../setup/test-env.setup";
import { useRealTestApplication } from "../../helpers/real-app.helper";
import { createUserFixture } from "../../fixtures/user.factory";
import { extractAccessToken } from "../../helpers/auth-cookie.helper";

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { Hobby } from "../../../src/entities/hobby.entity";

describe("Hobby pin concurrency and integrity", () => {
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


  async function getHobbies(accessToken: string) {
    const response = await runtime.createClient().get(
      "/api/hobbies",
      { accessToken }
    );

    expect(response.status).toBe(200);

    expect(Array.isArray(response.body.data)).toBe(true);

    return response.body.data as Array<{
      id: number | string;
      name: string;
      description: string | null;
      isPinned: boolean;
    }>;
  }

  async function pin(
    accessToken: string,
    hobbyId: number | string
  ) {
    const response = await runtime.createClient().post(
      "/api/hobbies/" + hobbyId + "/pin",
      { accessToken }
    );

    expect(response.status).toBe(200);
  }

  async function unpin(
    accessToken: string,
    hobbyId: number | string
  ) {
    const response = await runtime.createClient().delete(
      "/api/hobbies/" + hobbyId + "/pin",
      { accessToken }
    );

    expect(response.status).toBe(200);
  }


  async function pinnedIds(token: string) {
    return (await getHobbies(token))
      .filter(row => row.isPinned)
      .map(row => String(row.id))
      .sort();
  }

  async function requestPin(
    method: "POST" | "DELETE",
    id: string,
    accessToken?: string
  ) {
    const client = runtime.createClient();

    const url = "/api/hobbies/" +
      encodeURIComponent(id) + "/pin";

    const options = accessToken
      ? { accessToken }
      : {};

    return method === "POST"
      ? client.post(url, options)
      : client.delete(url, options);
  }

  async function expectMissingPin(
    token: string,
    hobbyId: number | string
  ) {
    const response = await requestPin(
      "DELETE",
      String(hobbyId),
      token
    );

    expect(response.status).toBe(404);

    expect(response.body.success).toBe(false);
  }


  type PinRow = {
    id: number | string;
    user_id: number | string;
    hobby_id: number | string;
    is_pinned: number | string | boolean;
  };

  async function readPinRows(): Promise<PinRow[]> {
    await assertSafeDatabase();

    return runtime.getDataSource().query(
      "SELECT id, user_id, hobby_id, is_pinned " +
      "FROM user_hobbies ORDER BY id ASC"
    );
  }

  async function expectSinglePin(
    hobbyId: number | string,
    pinned: boolean
  ) {
    const rows = await readPinRows();

    expect(rows).toHaveLength(1);

    const row = rows[0]!;

    expect(String(row.hobby_id))
      .toBe(String(hobbyId));

    expect(Number(row.is_pinned))
      .toBe(pinned ? 1 : 0);

    return row;
  }

  async function expectPinSuccess(
    token: string,
    hobbyId: number | string
  ) {
    const response = await requestPin(
      "POST",
      String(hobbyId),
      token
    );

    expect(response.status).toBe(200);

    expect(response.body.data.isPinned).toBe(true);

    expect(String(response.body.data.hobby.id))
      .toBe(String(hobbyId));
  }

  it("creates exactly one relation on the first pin", async () => {
    const hobby = await createHobby(
      "First pin relation",
      null
    );

    const token = await loginUser();

    expect(await readPinRows()).toEqual([]);

    await expectPinSuccess(token, hobby.id);

    await expectSinglePin(hobby.id, true);

    expect(await pinnedIds(token))
      .toEqual([String(hobby.id)]);
  });

  it("reuses the same relation during repeated pin requests", async () => {
    const hobby = await createHobby(
      "Repeated pin relation",
      null
    );

    const token = await loginUser();

    await expectPinSuccess(token, hobby.id);

    const before = await expectSinglePin(
      hobby.id,
      true
    );

    for (let i = 0; i < 5; i++) {
      await expectPinSuccess(token, hobby.id);
    }

    const after = await expectSinglePin(
      hobby.id,
      true
    );

    expect(after).toEqual(before);
  });

  it("unpins without deleting the relation", async () => {
    const hobby = await createHobby(
      "Unpin relation integrity",
      null
    );

    const token = await loginUser();

    await pin(token, hobby.id);

    const before = await expectSinglePin(
      hobby.id,
      true
    );

    const response = await requestPin(
      "DELETE",
      String(hobby.id),
      token
    );

    expect(response.status).toBe(200);

    expect(response.body.data.isPinned).toBe(false);

    const after = await expectSinglePin(
      hobby.id,
      false
    );

    expect(String(after.id)).toBe(String(before.id));

    expect(String(after.user_id))
      .toBe(String(before.user_id));

    expect(await pinnedIds(token)).toEqual([]);
  });

  it("reactivates the existing relation after unpinning", async () => {
    const hobby = await createHobby(
      "Repin relation integrity",
      null
    );

    const token = await loginUser();

    await pin(token, hobby.id);

    const original = await expectSinglePin(
      hobby.id,
      true
    );

    await unpin(token, hobby.id);

    await expectSinglePin(hobby.id, false);

    await expectPinSuccess(token, hobby.id);

    const restored = await expectSinglePin(
      hobby.id,
      true
    );

    expect(restored).toEqual(original);
  });

  it.each([2, 5, 10])(
    "preserves one relation during %i concurrent pin requests",
    async count => {
      const hobby = await createHobby(
        "Concurrent pin target",
        null
      );

      const token = await loginUser();

      expect(await readPinRows()).toEqual([]);

      const responses = await Promise.all(
        Array.from(
          { length: count },
          () => requestPin(
            "POST",
            String(hobby.id),
            token
          )
        )
      );

      expect(responses).toHaveLength(count);

      for (const response of responses) {
        expect(response.status).toBe(200);

        expect(response.body.data.isPinned)
          .toBe(true);

        expect(String(response.body.data.hobby.id))
          .toBe(String(hobby.id));
      }

      await expectSinglePin(hobby.id, true);

      expect(await pinnedIds(token))
        .toEqual([String(hobby.id)]);
    }
  );

  it("isolates concurrent pins from different users", async () => {
    const hobby = await createHobby(
      "Shared concurrent hobby",
      null
    );

    const tokens = [
      await loginUser(),
      await loginUser(),
      await loginUser()
    ];

    await Promise.all(
      tokens.flatMap(token =>
        Array.from(
          { length: 3 },
          () => expectPinSuccess(token, hobby.id)
        )
      )
    );

    const rows = await readPinRows();

    expect(rows).toHaveLength(3);

    expect(
      new Set(rows.map(row => String(row.user_id))).size
    ).toBe(3);

    for (const row of rows) {
      expect(String(row.hobby_id))
        .toBe(String(hobby.id));

      expect(Number(row.is_pinned)).toBe(1);
    }

    for (const token of tokens) {
      expect(await pinnedIds(token))
        .toEqual([String(hobby.id)]);
    }
  });

  it("isolates concurrent pins for different hobbies", async () => {
    const hobbies = [
      await createHobby("Concurrent hobby A", null),
      await createHobby("Concurrent hobby B", null),
      await createHobby("Concurrent hobby C", null)
    ];

    const token = await loginUser();

    await Promise.all(
      hobbies.flatMap(hobby =>
        Array.from(
          { length: 3 },
          () => expectPinSuccess(token, hobby.id)
        )
      )
    );

    const rows = await readPinRows();

    expect(rows).toHaveLength(3);

    expect(
      new Set(rows.map(row => String(row.user_id))).size
    ).toBe(1);

    expect(
      rows.map(row => String(row.hobby_id)).sort()
    ).toEqual(
      hobbies.map(hobby => String(hobby.id)).sort()
    );

    expect(
      rows.every(row => Number(row.is_pinned) === 1)
    ).toBe(true);

    expect(await pinnedIds(token)).toEqual(
      hobbies.map(hobby => String(hobby.id)).sort()
    );
  });

  it("preserves one inactive relation during concurrent unpin requests", async () => {
    const hobby = await createHobby(
      "Concurrent unpin target",
      null
    );

    const token = await loginUser();

    await pin(token, hobby.id);

    const before = await expectSinglePin(
      hobby.id,
      true
    );

    const responses = await Promise.all(
      Array.from(
        { length: 10 },
        () => requestPin(
          "DELETE",
          String(hobby.id),
          token
        )
      )
    );

    for (const response of responses) {
      expect(response.status).toBe(200);

      expect(response.body.data.isPinned)
        .toBe(false);
    }

    const after = await expectSinglePin(
      hobby.id,
      false
    );

    expect(String(after.id)).toBe(String(before.id));

    expect(await pinnedIds(token)).toEqual([]);
  });

  it("preserves integrity during mixed pin and unpin requests", async () => {
    const hobby = await createHobby(
      "Mixed concurrent pin target",
      null
    );

    const token = await loginUser();

    await pin(token, hobby.id);

    const before = await expectSinglePin(
      hobby.id,
      true
    );

    const methods = [
      "POST",
      "DELETE",
      "POST",
      "DELETE",
      "POST",
      "DELETE",
      "POST",
      "DELETE",
      "POST",
      "DELETE"
    ] as const;

    const responses = await Promise.all(
      methods.map(method =>
        requestPin(
          method,
          String(hobby.id),
          token
        )
      )
    );

    for (let i = 0; i < responses.length; i++) {
      const response = responses[i]!;

      expect(response.status).toBe(200);

      expect(response.body.data.isPinned)
        .toBe(methods[i] === "POST");
    }

    const rows = await readPinRows();

    expect(rows).toHaveLength(1);

    const after = rows[0]!;

    expect(String(after.id)).toBe(String(before.id));

    expect(String(after.user_id))
      .toBe(String(before.user_id));

    expect(String(after.hobby_id))
      .toBe(String(hobby.id));

    expect([0, 1]).toContain(
      Number(after.is_pinned)
    );

    const expectedIds = Number(after.is_pinned) === 1
      ? [String(hobby.id)]
      : [];

    expect(await pinnedIds(token))
      .toEqual(expectedIds);

    await expectPinSuccess(token, hobby.id);

    await expectSinglePin(hobby.id, true);

    await unpin(token, hobby.id);

    await expectSinglePin(hobby.id, false);
  });

  it("enforces the database unique user and hobby constraint", async () => {
    const hobby = await createHobby(
      "Unique relation constraint",
      null
    );

    const token = await loginUser();

    await pin(token, hobby.id);

    const original = await expectSinglePin(
      hobby.id,
      true
    );

    await assertSafeDatabase();

    const outcome = await runtime.getDataSource().query(
      "INSERT INTO user_hobbies " +
      "(user_id, hobby_id, is_pinned) " +
      "VALUES (?, ?, ?)",
      [
        original.user_id,
        original.hobby_id,
        1
      ]
    ).then(
      () => ({ rejected: false as const }),
      error => ({ rejected: true as const, error })
    );

    expect(outcome.rejected).toBe(true);

    if (!outcome.rejected) {
      throw new Error("Duplicate relation accepted");
    }

    expect(outcome.error?.driverError?.code)
      .toBe("ER_DUP_ENTRY");

    expect(await readPinRows()).toEqual([original]);

    expect(await pinnedIds(token))
      .toEqual([String(hobby.id)]);
  });
});
